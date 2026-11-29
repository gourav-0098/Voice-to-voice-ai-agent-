import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

export const DEFAULT_GROQ_AUTH_COOLDOWN_MS = 5 * 60_000;

const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ERR_NETWORK",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/**
 * Create an Error carrying an HTTP status code and response body for uniform failover handling.
 */
export function createGroqHttpError(status, bodyText = "", contextLabel = "Groq") {
  const err = new Error(`${contextLabel} HTTP ${status}: ${bodyText}`);
  err.status = Number(status);
  err.body = String(bodyText || "");
  return err;
}

function extractHttpStatus(err) {
  if (Number.isFinite(Number(err?.status)) && Number(err.status) > 0) {
    return Number(err.status);
  }
  const msg = String(err?.message || "");
  const match = msg.match(/\bHTTP\s+(\d{3})\b/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function isNetworkOrTransportError(err) {
  if (!err || typeof err !== "object") return false;
  if (err.isNetworkError === true) return true;
  if (err.name === "TypeError") {
    const msg = String(err.message || "").toLowerCase();
    if (msg.includes("fetch") || msg.includes("network") || msg.includes("socket")) {
      return true;
    }
  }
  const code = String(err.code || err.cause?.code || "").toUpperCase();
  if (NETWORK_ERROR_CODES.has(code)) return true;

  const msg = String(err.message || "").toLowerCase();
  return (
    msg.includes("fetch failed") ||
    msg.includes("network error") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("eai_again") ||
    msg.includes("socket hang up") ||
    msg.includes("etimedout") ||
    msg.includes("getaddrinfo")
  );
}

/**
 * Classify a Groq API error according to failover policy:
 * - Upstream aborts & per-attempt timeouts: never retry on Key 2
 * - 429 / quota / rate-limit errors: NEVER fail over to Key 2 (no rate-limit bypass)
 * - 401 / 403 auth/key errors: fail over to Key 2 and put failing key in cooldown
 * - 5xx / transport network errors: fail over to Key 2 cleanly
 * - Other 4xx client errors & non-network logic errors (e.g. empty reply): do not fail over
 */
export function classifyGroqFailure(err, { signal = null } = {}) {
  const msg = String(err?.message || "");

  if (
    err?.isUpstreamAbort === true ||
    signal?.aborted ||
    msg === "OPERATION_ABORTED" ||
    msg.includes("OPERATION_ABORTED")
  ) {
    return { failover: false, markUnhealthy: false, status: null, reason: "upstream_abort" };
  }

  if (err?.isAttemptTimeout === true) {
    return { failover: false, markUnhealthy: false, status: null, reason: "attempt_timeout" };
  }

  const status = extractHttpStatus(err);

  if (
    status === 429 ||
    (!status && /\b429\b|rate_limit_exceeded|rate limit reached/i.test(msg))
  ) {
    return { failover: false, markUnhealthy: false, status: 429, reason: "rate_limit_no_bypass" };
  }

  if (status === 401 || status === 403) {
    return { failover: true, markUnhealthy: true, status, reason: "auth_error" };
  }

  if (status !== null && status >= 500 && status <= 599) {
    return { failover: true, markUnhealthy: false, status, reason: "server_error" };
  }

  if (status !== null) {
    return { failover: false, markUnhealthy: false, status, reason: "client_error" };
  }

  if (err?.name === "AbortError") {
    return { failover: false, markUnhealthy: false, status: null, reason: "aborted" };
  }

  if (isNetworkOrTransportError(err)) {
    return { failover: true, markUnhealthy: false, status: null, reason: "network_error" };
  }

  return { failover: false, markUnhealthy: false, status: null, reason: "non_retryable" };
}

/**
 * Primary-then-backup Groq API key manager.
 * Uses GROQ_API_KEY first and fails over to GROQ_API_KEY2 only on key or service failures
 * (missing Key 1, 401/403, 5xx, network errors), never to bypass 429 rate limits.
 */
class GroqKeyManager {
  constructor() {
    this.keyStatus = new Map();
    this.rateCooldowns = new Map();
    const entries = this.getKeyEntries();
    if (entries.length > 0) {
      console.log(
        `🔑 [GROQ KEY POOL] Configured ${entries.length} Groq key slot(s) [${entries.map((e) => e.envName).join(" -> ")}] (key/service failover only, no 429 bypass)`
      );
    }
  }

  /**
   * Read active keys dynamically from process.env in strict primary->backup order, deduplicated.
   */
  getKeyEntries() {
    const entries = [];
    const seen = new Set();

    const candidates = [
      { slot: 1, envName: "GROQ_API_KEY", value: process.env.GROQ_API_KEY },
      { slot: 2, envName: "GROQ_API_KEY2", value: process.env.GROQ_API_KEY2 || process.env.GROQ_API_KEY_2 },
    ];

    for (const c of candidates) {
      const trimmed = typeof c.value === "string" ? c.value.trim() : "";
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        entries.push({ slot: c.slot, envName: c.envName, key: trimmed });
      }
    }

    return entries;
  }

  getKeys() {
    return this.getKeyEntries().map((e) => e.key);
  }

  hasConfiguredKey() {
    return this.getKeyEntries().length > 0;
  }

  /**
   * Return primary healthy key entry (for callers/telemetry inspecting preferred slot).
   */
  getPrimaryEntry(now = Date.now()) {
    const entries = this.getOrderedEntries(null, now);
    return entries[0] || null;
  }

  /**
   * Order configured keys with healthy primary first; keys in auth cooldown move behind healthy backup.
   */
  getOrderedEntries(explicitEntries = null, now = Date.now()) {
    const entries = Array.isArray(explicitEntries) ? explicitEntries : this.getKeyEntries();
    if (entries.length <= 1) return entries;

    const healthy = [];
    const unhealthy = [];
    for (const entry of entries) {
      const status = this.keyStatus.get(entry.key);
      if (status && status.unhealthyUntil > now) {
        unhealthy.push(entry);
      } else {
        healthy.push(entry);
      }
    }
    return [...healthy, ...unhealthy];
  }

  markKeyUnhealthy(apiKey, { slot = 1, envName = "GROQ_API_KEY", reason = "auth_error", status = null, cooldownMs = DEFAULT_GROQ_AUTH_COOLDOWN_MS } = {}) {
    if (!apiKey) return;
    const prev = this.keyStatus.get(apiKey) || { failureCount: 0 };
    const duration = Number.isFinite(cooldownMs) && cooldownMs > 0 ? cooldownMs : DEFAULT_GROQ_AUTH_COOLDOWN_MS;
    this.keyStatus.set(apiKey, {
      unhealthyUntil: Date.now() + duration,
      reason,
      statusCode: status,
      failureCount: prev.failureCount + 1,
    });
    console.warn(
      `⚠️ [GROQ KEY HEALTH] ${envName} (slot #${slot}) marked unhealthy for ${Math.round(duration / 1000)}s (${reason}${status ? ` HTTP ${status}` : ""}).`
    );
  }

  markKeyCooldown(apiKey, { slot = 1, envName = "GROQ_API_KEY", reason = "rate_limit", status = 429, cooldownMs = 60_000 } = {}) {
    if (!apiKey) return;
    const duration = Number.isFinite(cooldownMs) && cooldownMs > 0 ? cooldownMs : 60_000;
    this.rateCooldowns.set(apiKey, {
      cooldownUntil: Date.now() + duration,
      reason,
      statusCode: status,
      slot,
      envName,
    });
  }

  /**
   * Return per-slot status ("ok" | "cooldown" | "invalid" | "unconfigured") with zero key material.
   */
  getKeySlotStatuses(now = Date.now()) {
    const rawSlots = [
      { slot: 1, envName: "GROQ_API_KEY", value: process.env.GROQ_API_KEY },
      { slot: 2, envName: "GROQ_API_KEY2", value: process.env.GROQ_API_KEY2 || process.env.GROQ_API_KEY_2 },
    ];

    return rawSlots.map(({ slot, envName, value }) => {
      const trimmed = typeof value === "string" ? value.trim() : "";
      if (!trimmed) {
        return { slot, envName, configured: false, status: "unconfigured" };
      }

      const authEntry = this.keyStatus.get(trimmed);
      if (authEntry && authEntry.unhealthyUntil > now) {
        return {
          slot,
          envName,
          configured: true,
          status: "invalid",
          reason: authEntry.reason || "auth_error",
          until: new Date(authEntry.unhealthyUntil).toISOString(),
        };
      }

      const cooldownEntry = this.rateCooldowns.get(trimmed);
      if (cooldownEntry && cooldownEntry.cooldownUntil > now) {
        return {
          slot,
          envName,
          configured: true,
          status: "cooldown",
          reason: cooldownEntry.reason || "rate_limit",
          until: new Date(cooldownEntry.cooldownUntil).toISOString(),
        };
      }

      return { slot, envName, configured: true, status: "ok" };
    });
  }

  resetKeyHealth() {
    this.keyStatus.clear();
    this.rateCooldowns.clear();
  }

  /**
   * Execute an async Groq operation using GROQ_API_KEY first, failing over to GROQ_API_KEY2
   * strictly on key/service failures (never on 429 rate limits).
   */
  async executeWithFailover(
    operationFn,
    { signal = null, authCooldownMs = DEFAULT_GROQ_AUTH_COOLDOWN_MS, keyEntries = null } = {}
  ) {
    if (signal?.aborted) {
      const abortErr = new Error("OPERATION_ABORTED");
      abortErr.name = "AbortError";
      abortErr.isUpstreamAbort = true;
      throw abortErr;
    }

    const candidates = this.getOrderedEntries(keyEntries);
    if (candidates.length === 0) {
      throw new Error("GROQ_API_KEY not configured");
    }

    let lastError = null;

    for (let i = 0; i < candidates.length; i++) {
      const entry = candidates[i];
      if (signal?.aborted) {
        const abortErr = new Error("OPERATION_ABORTED");
        abortErr.name = "AbortError";
        abortErr.isUpstreamAbort = true;
        throw abortErr;
      }

      try {
        return await operationFn(entry.key, {
          slot: entry.slot,
          envName: entry.envName,
          attemptIndex: i,
          totalCandidates: candidates.length,
        });
      } catch (err) {
        lastError = err;
        const classification = classifyGroqFailure(err, { signal });

        if (classification.markUnhealthy) {
          this.markKeyUnhealthy(entry.key, {
            slot: entry.slot,
            envName: entry.envName,
            reason: classification.reason,
            status: classification.status,
            cooldownMs: authCooldownMs,
          });
        } else if (classification.reason === "rate_limit_no_bypass") {
          this.markKeyCooldown(entry.key, {
            slot: entry.slot,
            envName: entry.envName,
            reason: "rate_limit",
            status: 429,
            cooldownMs: 60_000,
          });
        }

        const hasNext = i < candidates.length - 1;
        if (!classification.failover || !hasNext) {
          throw err;
        }

        const next = candidates[i + 1];
        console.warn(
          `🔄 [GROQ FAILOVER] ${entry.envName} (slot #${entry.slot}) failed (${classification.reason}${classification.status ? ` HTTP ${classification.status}` : ""}); switching to ${next.envName} (slot #${next.slot}).`
        );
      }
    }

    throw lastError || new Error("All configured Groq API keys failed");
  }
}

export const groqKeyManager = new GroqKeyManager();
export default groqKeyManager;
