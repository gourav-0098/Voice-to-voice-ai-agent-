/**
 * Shared LLM Provider Timeouts & Circuit Breaker
 * backend/services/providerResilience.js
 *
 * Centralizes:
 * 1. Streaming timeouts: TTFT (8-10s, default 9s) and inter-chunk stall (5s).
 * 2. Non-streaming generous total timeouts (25s-35s).
 * 3. Shared provider circuit breaker ("gemini" | "groq"): opens only after
 *    2 failures within 30s and logs provider, reason, and duration.
 */

export const STREAM_TTFT_MIN_MS = 8_000;
export const STREAM_TTFT_MAX_MS = 10_000;
export const STREAM_TTFT_TIMEOUT_MS = 9_000;
export const STREAM_CHUNK_STALL_TIMEOUT_MS = 5_000;

export const NON_STREAMING_TIMEOUT_MIN_MS = 25_000;
export const NON_STREAMING_TIMEOUT_MAX_MS = 35_000;

export const PROVIDER_CIRCUIT_BREAKER_MS = 60_000;
export const CIRCUIT_FAILURE_WINDOW_MS = 30_000;
export const CIRCUIT_FAILURE_THRESHOLD = 2;

export const providerCircuitBreakers = new Map(); // provider -> { blockedUntil, reason, model, trippedAt, durationMs, failuresInWindow }
export const providerFailureHistory = new Map(); // provider -> Array<{ at, reason, model }>

export function resolveNonStreamingTimeoutMs({ maxTokens = 1200, timeoutMs = null } = {}) {
  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    return timeoutMs;
  }
  return Math.max(
    NON_STREAMING_TIMEOUT_MIN_MS,
    Math.min(NON_STREAMING_TIMEOUT_MAX_MS, Math.ceil((maxTokens || 1200) * 20))
  );
}

export function resolveStreamingTimeouts({ ttftTimeoutMs = null, chunkStallTimeoutMs = null } = {}) {
  const ttft =
    typeof ttftTimeoutMs === "number" && Number.isFinite(ttftTimeoutMs) && ttftTimeoutMs > 0
      ? ttftTimeoutMs
      : STREAM_TTFT_TIMEOUT_MS;
  const stall =
    typeof chunkStallTimeoutMs === "number" && Number.isFinite(chunkStallTimeoutMs) && chunkStallTimeoutMs > 0
      ? chunkStallTimeoutMs
      : STREAM_CHUNK_STALL_TIMEOUT_MS;
  return { ttftTimeoutMs: ttft, chunkStallTimeoutMs: stall };
}

export function isProviderCircuitOpen(provider, now = Date.now()) {
  const entry = providerCircuitBreakers.get(provider);
  if (!entry) return false;
  if (now >= entry.blockedUntil) {
    providerCircuitBreakers.delete(provider);
    return false;
  }
  return true;
}

/**
 * Directly open a provider circuit breaker and emit structured trip log
 * (provider, reason, duration). Used directly when threshold is reached or forced.
 */
export function tripProviderCircuitBreaker(
  provider,
  {
    reason = "2_FAILURES_IN_30S",
    model = null,
    durationMs = PROVIDER_CIRCUIT_BREAKER_MS,
    failuresInWindow = CIRCUIT_FAILURE_THRESHOLD,
    now = Date.now(),
  } = {}
) {
  const blockedUntil = now + durationMs;
  providerCircuitBreakers.set(provider, {
    blockedUntil,
    reason,
    model,
    trippedAt: now,
    durationMs,
    failuresInWindow,
  });
  providerFailureHistory.delete(provider);
  console.warn(
    `⚡ [CIRCUIT BREAKER TRIP] provider=${provider} reason=${reason} duration=${durationMs}ms (${Math.round(durationMs / 1000)}s)${model ? ` model=${model}` : ""} failures=${failuresInWindow}`
  );
  return providerCircuitBreakers.get(provider);
}

/**
 * Record a provider failure inside the rolling 30s window.
 * Opens the circuit breaker ONLY after >= 2 failures within 30s.
 * Returns { tripped: boolean, failureCount: number, breaker: Object|null }.
 */
export function recordProviderFailure(
  provider,
  {
    reason = "failure",
    model = null,
    durationMs = PROVIDER_CIRCUIT_BREAKER_MS,
    windowMs = CIRCUIT_FAILURE_WINDOW_MS,
    threshold = CIRCUIT_FAILURE_THRESHOLD,
    now = Date.now(),
  } = {}
) {
  if (!provider) return { tripped: false, failureCount: 0, breaker: null };
  if (isProviderCircuitOpen(provider, now)) {
    return {
      tripped: true,
      failureCount: providerCircuitBreakers.get(provider)?.failuresInWindow || threshold,
      breaker: providerCircuitBreakers.get(provider),
    };
  }

  const prev = providerFailureHistory.get(provider) || [];
  const recent = prev.filter((item) => now - item.at <= windowMs);
  recent.push({ at: now, reason, model });
  providerFailureHistory.set(provider, recent);

  if (recent.length >= threshold) {
    const breaker = tripProviderCircuitBreaker(provider, {
      reason,
      model,
      durationMs,
      failuresInWindow: recent.length,
      now,
    });
    return { tripped: true, failureCount: recent.length, breaker };
  }

  console.warn(
    `⚠️ [CIRCUIT BREAKER] provider=${provider} recorded failure ${recent.length}/${threshold} within ${Math.round(windowMs / 1000)}s (reason=${reason}${model ? `, model=${model}` : ""}); breaker remains closed.`
  );
  return { tripped: false, failureCount: recent.length, breaker: null };
}

export function resetAllProviderBreakers() {
  providerCircuitBreakers.clear();
  providerFailureHistory.clear();
}

export function createTimeoutError(message, { isStall = false } = {}) {
  const err = new Error(message);
  err.name = "TimeoutError";
  err.isAttemptTimeout = true;
  if (isStall) err.isStreamStall = true;
  return err;
}

/**
 * Race a single stream chunk read against an explicit deadline.
 */
export async function readWithDeadline(reader, timeoutMs, timeoutMessage, { isStall = false } = {}) {
  let timer;
  try {
    return await Promise.race([
      reader.read(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(createTimeoutError(timeoutMessage, { isStall }));
        }, Math.max(1, timeoutMs));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default {
  STREAM_TTFT_MIN_MS,
  STREAM_TTFT_MAX_MS,
  STREAM_TTFT_TIMEOUT_MS,
  STREAM_CHUNK_STALL_TIMEOUT_MS,
  NON_STREAMING_TIMEOUT_MIN_MS,
  NON_STREAMING_TIMEOUT_MAX_MS,
  PROVIDER_CIRCUIT_BREAKER_MS,
  CIRCUIT_FAILURE_WINDOW_MS,
  CIRCUIT_FAILURE_THRESHOLD,
  providerCircuitBreakers,
  providerFailureHistory,
  resolveNonStreamingTimeoutMs,
  resolveStreamingTimeouts,
  isProviderCircuitOpen,
  tripProviderCircuitBreaker,
  recordProviderFailure,
  resetAllProviderBreakers,
  createTimeoutError,
  readWithDeadline,
};
