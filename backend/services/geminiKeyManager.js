import { GoogleGenAI } from "@google/genai";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

/**
 * Intelligent Multi-Key Manager for Google Gemini API
 * Automatically detects GEMINI_API_KEY, GEMINI_API_KEY2, GEMINI_API_KEY3, ...
 * Provides Round-Robin load distribution and instant 429 quota failover.
 */

class GeminiKeyManager {
  constructor() {
    this.keyPool = [];
    this.clientCache = new Map();
    this.keyStatus = new Map(); // key -> { rateLimitedUntil: timestamp, failureCount: number }
    this.unsupportedModelsByKey = new Map(); // key -> Set<modelName>
    this.currentIndex = 0;
    this.refreshKeys();
  }

  /**
   * Scan process.env for all GEMINI_API_KEY variants
   */
  refreshKeys() {
    const detected = [];
    
    // Primary key
    if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
      detected.push(process.env.GEMINI_API_KEY.trim());
    }

    // Numbered keys (e.g., GEMINI_API_KEY2, GEMINI_API_KEY3, ... GEMINI_API_KEY10)
    for (let i = 2; i <= 20; i++) {
      const val = process.env[`GEMINI_API_KEY${i}`] || process.env[`GEMINI_API_KEY_${i}`];
      if (val && val.trim() && !detected.includes(val.trim())) {
        detected.push(val.trim());
      }
    }

    this.keyPool = detected;
    console.log(`🔑 [GEMINI KEY POOL] Loaded ${this.keyPool.length} active Gemini API key(s) for load balancing & failover`);
  }

  /**
   * Get all active keys
   */
  getKeys() {
    if (this.keyPool.length === 0) {
      this.refreshKeys();
    }
    return this.keyPool;
  }

  /**
   * Pick next eligible key (Round-Robin with cooldown awareness)
   */
  getNextKey() {
    const keys = this.getKeys();
    if (keys.length === 0) return null;
    if (keys.length === 1) return keys[0];

    const now = Date.now();

    // Find next key that is not in 429 rate-limit cooldown
    for (let attempts = 0; attempts < keys.length; attempts++) {
      const candidate = keys[this.currentIndex % keys.length];
      this.currentIndex = (this.currentIndex + 1) % keys.length;

      const status = this.keyStatus.get(candidate);
      if (!status || status.rateLimitedUntil <= now) {
        return candidate;
      }
    }

    // If all keys are currently cooling down, return the one with the earliest expiry
    let bestKey = keys[0];
    let earliestCooldown = Infinity;
    for (const k of keys) {
      const s = this.keyStatus.get(k);
      const expiry = s?.rateLimitedUntil || 0;
      if (expiry < earliestCooldown) {
        earliestCooldown = expiry;
        bestKey = k;
      }
    }
    return bestKey;
  }

  /**
   * Mark a key as rate-limited (429) for a cooldown duration
   */
  markRateLimited(apiKey, cooldownSeconds = 60) {
    if (!apiKey) return;
    const keySlot = this.getKeys().indexOf(apiKey) + 1;
    const until = Date.now() + cooldownSeconds * 1000;
    const current = this.keyStatus.get(apiKey) || { failureCount: 0 };
    this.keyStatus.set(apiKey, {
      rateLimitedUntil: until,
      failureCount: current.failureCount + 1,
    });
    console.warn(`⏳ [GEMINI RATE-LIMIT] Key slot #${keySlot || 1} rate-limited (429). Cooled down for ${cooldownSeconds}s.`);
  }

  /**
   * Get or create a GoogleGenAI SDK client instance for a key
   */
  getClient(apiKey) {
    const key = apiKey || this.getNextKey();
    if (!key) return null;

    if (!this.clientCache.has(key)) {
      try {
        const client = new GoogleGenAI({ apiKey: key });
        this.clientCache.set(key, client);
      } catch (err) {
        console.warn("⚠️ Failed to initialize GoogleGenAI client:", err.message);
        return null;
      }
    }
    return {
      client: this.clientCache.get(key),
      apiKey: key,
    };
  }

  markModelUnsupported(apiKey, modelName) {
    if (!apiKey || !modelName) return;
    const normalized = String(modelName).trim();
    if (!this.unsupportedModelsByKey.has(apiKey)) {
      this.unsupportedModelsByKey.set(apiKey, new Set());
    }
    this.unsupportedModelsByKey.get(apiKey).add(normalized);
  }

  isModelSupportedForKey(apiKey, modelName) {
    if (!apiKey || !modelName) return true;
    const set = this.unsupportedModelsByKey.get(apiKey);
    return !set || !set.has(String(modelName).trim());
  }

  getSupportedModelsForKey(apiKey, models = []) {
    return (models || []).filter((m) => this.isModelSupportedForKey(apiKey, m));
  }

  /**
   * Probe model access across every configured key at startup (metadata-only, no tokens spent).
   * Logs a clean model/key matrix without printing any API keys.
   */
  async probeModelKeyMatrix(models = []) {
    const keys = this.getKeys();
    const matrix = [];
    if (keys.length === 0 || !models || models.length === 0) return matrix;

    for (let i = 0; i < keys.length; i++) {
      const apiKey = keys[i];
      const slot = i + 1;
      const { client } = this.getClient(apiKey) || {};
      const supported = [];
      const unsupported = [];

      for (const m of models) {
        if (!client) {
          unsupported.push(`${m}(no_client)`);
          continue;
        }
        try {
          await Promise.race([
            client.models.get({ model: m }),
            new Promise((_, rej) => setTimeout(() => rej(new Error("TIMEOUT")), 6000)),
          ]);
          supported.push(m);
        } catch (err) {
          const msg = String(err?.message || "");
          if (msg.includes("404") || msg.includes("NOT_FOUND") || msg.includes("no longer available")) {
            this.markModelUnsupported(apiKey, m);
            unsupported.push(`${m}(404)`);
          } else {
            // Non-404 errors (e.g., timeout/transient) do not permanently blacklist the model
            supported.push(`${m}(unverified)`);
          }
        }
      }

      matrix.push({ slot, supported, unsupported });
      console.log(
        `🔎 [GEMINI MATRIX] Key #${slot}: accessible=[${supported.join(", ")}]${unsupported.length ? ` | unsupported=[${unsupported.join(", ")}]` : ""}`
      );
    }

    return matrix;
  }

  /**
   * Execute an operation with automatic multi-key failover
   */
  async executeWithFailover(operationFn) {
    const keys = this.getKeys();
    if (keys.length === 0) {
      throw new Error("No Gemini API keys available in environment.");
    }

    // Fail fast if every configured key is already inside its 429 cooldown window
    const now = Date.now();
    const allRateLimited = keys.every((k) => {
      const s = this.keyStatus.get(k);
      return Boolean(s && s.rateLimitedUntil > now);
    });
    if (allRateLimited) {
      const err = new Error(`All ${keys.length} Gemini API key(s) in 429 rate-limit cooldown.`);
      err.status = 429;
      throw err;
    }

    // Try keys in sequence starting from next round-robin key
    const startingIndex = this.currentIndex;
    let lastError = null;

    for (let i = 0; i < keys.length; i++) {
      const key = keys[(startingIndex + i) % keys.length];
      const slotNum = ((startingIndex + i) % keys.length) + 1;
      const status = this.keyStatus.get(key);

      // Skip keys cooling down
      if (status && status.rateLimitedUntil > Date.now()) {
        continue;
      }

      try {
        const { client } = this.getClient(key);
        if (!client) continue;

        const result = await operationFn(client, key);
        this.currentIndex = (startingIndex + i + 1) % keys.length;
        return result;
      } catch (err) {
        lastError = err;
        const msg = String(err?.message || "");
        if (err?.name === "AbortError" || msg === "OPERATION_ABORTED" || msg.includes("OPERATION_ABORTED")) {
          throw err;
        }
        const isRateLimit = err?.status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota");

        if (isRateLimit) {
          this.markRateLimited(key, 60);
          console.warn(`🔄 [GEMINI FAILOVER] Key slot #${slotNum} reached quota limit. Switching to next key...`);
        } else {
          console.warn(`⚠️ [GEMINI KEY ERROR] Key slot #${slotNum} reported error:`, msg);
          if (err?.status === 503 || msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("timed out") || msg.includes("TIMEOUT")) {
            // Service-level overload or timeout is provider-wide, fail immediately so caller can fail over to Groq
            throw err;
          }
        }
      }
    }

    throw lastError || new Error("All Gemini API keys failed.");
  }
}

export const geminiKeyManager = new GeminiKeyManager();
export default geminiKeyManager;
