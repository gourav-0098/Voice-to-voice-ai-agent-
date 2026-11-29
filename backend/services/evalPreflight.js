/**
 * Research Evaluation Preflight & Quota Headroom Gate
 * backend/services/evalPreflight.js
 *
 * Refuses to launch a research evaluation when synthesis models have zero active quota/availability,
 * instead of silently degrading into SAFE_EVIDENCE_SYNTHESIS fallback dumps.
 */

import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { geminiKeyManager } from "./geminiKeyManager.js";
import { groqKeyManager } from "./groqKeyManager.js";
import { COGNITIVE_MODELS, STABLE_GEMINI_FALLBACKS } from "./thinkingEngineService.js";
import { getThinkingConfigForModel } from "./aiService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

export const GEMINI_SYNTHESIS_MODELS = [
  ...new Set([COGNITIVE_MODELS.FAST_MODEL, ...STABLE_GEMINI_FALLBACKS].filter(Boolean)),
];

export const GROQ_SYNTHESIS_MODELS = [
  ...new Set([COGNITIVE_MODELS.FAST_REASONER, COGNITIVE_MODELS.BACKUP_REASONER].filter(Boolean)),
];

/**
 * Probes one Gemini model on one API key using a minimal 1-token generateContent call.
 * Never returns or logs raw API key values.
 */
export async function probeGeminiSynthesisModel({
  apiKey,
  model,
  keySlot = 1,
  fetchImpl = fetch,
  timeoutMs = 8000,
} = {}) {
  if (!apiKey || !model) {
    return {
      provider: "gemini",
      keySlot,
      model,
      available: false,
      status: 0,
      reason: "MISSING_KEY_OR_MODEL",
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const generationConfig = { maxOutputTokens: 16, temperature: 0 };
  const thinkingCfg = getThinkingConfigForModel(model, 250);
  if (thinkingCfg) {
    generationConfig.thinkingConfig = thinkingCfg;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();

  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "ok" }] }],
        generationConfig,
      }),
    });
    const body = await res.json().catch(() => ({}));
    const violations = (body?.error?.details || []).flatMap((d) => d.violations || []);
    const retryDelay = (body?.error?.details || []).find((d) => d.retryDelay)?.retryDelay || null;
    const errorStatus = body?.error?.status || null;
    const errorMessage = body?.error?.message ? String(body.error.message).slice(0, 220) : null;

    if (res.ok) {
      return {
        provider: "gemini",
        keySlot,
        model,
        available: true,
        status: res.status,
        latencyMs: Date.now() - t0,
        modelVersion: body?.modelVersion || null,
      };
    }

    return {
      provider: "gemini",
      keySlot,
      model,
      available: false,
      status: res.status,
      latencyMs: Date.now() - t0,
      reason: errorStatus || `HTTP_${res.status}`,
      errorMessage,
      quotaValue: violations[0]?.quotaValue || null,
      quotaId: violations[0]?.quotaId || null,
      retryDelay,
    };
  } catch (err) {
    return {
      provider: "gemini",
      keySlot,
      model,
      available: false,
      status: 0,
      latencyMs: Date.now() - t0,
      reason: err?.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR",
      errorMessage: String(err?.message || "Fetch error").slice(0, 180),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes one Groq synthesis model and extracts remaining RPD/TPM headers.
 */
export async function probeGroqSynthesisModel({
  apiKey,
  model,
  minRemainingRequests = 1,
  minRemainingTokens = 1,
  fetchImpl = fetch,
  timeoutMs = 8000,
} = {}) {
  if (!apiKey || !model) {
    return {
      provider: "groq",
      model,
      available: false,
      status: 0,
      reason: "MISSING_KEY_OR_MODEL",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();

  try {
    const res = await fetchImpl("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "ok" }],
        max_tokens: 1,
        temperature: 0,
      }),
    });
    const body = await res.json().catch(() => ({}));
    const limitRequests = Number(res.headers.get("x-ratelimit-limit-requests"));
    const remainingRequests = Number(res.headers.get("x-ratelimit-remaining-requests"));
    const limitTokens = Number(res.headers.get("x-ratelimit-limit-tokens"));
    const remainingTokens = Number(res.headers.get("x-ratelimit-remaining-tokens"));

    const hasRequestHeadroom = !Number.isFinite(remainingRequests) || remainingRequests >= minRemainingRequests;
    const hasTokenHeadroom = !Number.isFinite(remainingTokens) || remainingTokens >= minRemainingTokens;
    const available = res.ok && hasRequestHeadroom && hasTokenHeadroom;

    let reason = null;
    if (!res.ok) reason = body?.error?.type || body?.error?.code || `HTTP_${res.status}`;
    else if (!hasRequestHeadroom) reason = `INSUFFICIENT_RPD_HEADROOM(${remainingRequests}<${minRemainingRequests})`;
    else if (!hasTokenHeadroom) reason = `INSUFFICIENT_TPM_HEADROOM(${remainingTokens}<${minRemainingTokens})`;

    return {
      provider: "groq",
      model,
      available,
      status: res.status,
      latencyMs: Date.now() - t0,
      limitRequests: Number.isFinite(limitRequests) ? limitRequests : null,
      remainingRequests: Number.isFinite(remainingRequests) ? remainingRequests : null,
      limitTokens: Number.isFinite(limitTokens) ? limitTokens : null,
      remainingTokens: Number.isFinite(remainingTokens) ? remainingTokens : null,
      resetRequests: res.headers.get("x-ratelimit-reset-requests") || null,
      resetTokens: res.headers.get("x-ratelimit-reset-tokens") || null,
      reason,
      errorMessage: body?.error?.message ? String(body.error.message).slice(0, 200) : null,
    };
  } catch (err) {
    return {
      provider: "groq",
      model,
      available: false,
      status: 0,
      latencyMs: Date.now() - t0,
      reason: err?.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR",
      errorMessage: String(err?.message || "Fetch error").slice(0, 180),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Preflight check before launching a research eval.
 * Refuses start (`ok: false`) if configured synthesis model(s) have no usable quota,
 * instead of silently running degraded fallback dumps.
 */
export async function runResearchEvalPreflight({
  questionCount = 10,
  forceGroq = false,
  allowGroqFallback = false,
  minGroqRemainingRequests = Math.max(questionCount * 3, 5),
  minGroqRemainingTokens = 4000,
  geminiKeys = geminiKeyManager.getKeys(),
  groqApiKey = undefined,
  geminiModels = GEMINI_SYNTHESIS_MODELS,
  groqModels = GROQ_SYNTHESIS_MODELS,
  fetchImpl = fetch,
  timeoutMs = 8000,
  probeAllGemini = false,
} = {}) {
  const geminiChecks = [];
  const groqChecks = [];

  if (!forceGroq) {
    outer: for (let kIdx = 0; kIdx < (geminiKeys || []).length; kIdx++) {
      const apiKey = geminiKeys[kIdx];
      for (const model of geminiModels) {
        const res = await probeGeminiSynthesisModel({
          apiKey,
          model,
          keySlot: kIdx + 1,
          fetchImpl,
          timeoutMs,
        });
        geminiChecks.push(res);
        if (res.available && !probeAllGemini) {
          break outer;
        }
        // On 429 project quota exhaustion for a specific model, still check other models unless we already saw same underlying quota exhaustion
      }
    }

    const activeGemini = geminiChecks.find((c) => c.available) || null;
    if (activeGemini) {
      return {
        ok: true,
        provider: "gemini",
        activeModel: activeGemini.model,
        activeKeySlot: activeGemini.keySlot,
        reason: `Primary Gemini synthesis model '${activeGemini.model}' (key #${activeGemini.keySlot}) is reachable with active quota.`,
        geminiChecks,
        groqChecks,
      };
    }

    if (!allowGroqFallback) {
      const has429 = geminiChecks.some((c) => c.status === 429);
      return {
        ok: false,
        provider: "none",
        activeModel: null,
        reason: has429
          ? `Refusing research eval: primary Gemini synthesis models (${geminiModels.join(", ")}) have no remaining quota (429/unavailable/timeout across ${geminiKeys.length} key(s)). Pass --allow-groq-fallback only if Groq synthesis headroom is explicitly desired.`
          : `Refusing research eval: no primary Gemini synthesis model (${geminiModels.join(", ")}) responded cleanly across ${geminiKeys.length} key(s).`,
        geminiChecks,
        groqChecks,
      };
    }
  }

  const groqKeyEntries = typeof groqApiKey === "string"
    ? (groqApiKey.trim() ? [{ slot: 1, envName: "GROQ_API_KEY", key: groqApiKey.trim() }] : [])
    : groqKeyManager.getOrderedEntries();

  if (groqKeyEntries.length === 0) {
    for (const model of groqModels) {
      const res = await probeGroqSynthesisModel({
        apiKey: "",
        model,
        minRemainingRequests: minGroqRemainingRequests,
        minRemainingTokens: minGroqRemainingTokens,
        fetchImpl,
        timeoutMs,
      });
      groqChecks.push({ ...res, keySlot: 1 });
    }
  } else {
    for (let kIdx = 0; kIdx < groqKeyEntries.length; kIdx++) {
      const entry = groqKeyEntries[kIdx];
      const keyChecks = [];
      for (const model of groqModels) {
        const res = await probeGroqSynthesisModel({
          apiKey: entry.key,
          model,
          minRemainingRequests: minGroqRemainingRequests,
          minRemainingTokens: minGroqRemainingTokens,
          fetchImpl,
          timeoutMs,
        });
        const annotated = { ...res, keySlot: entry.slot };
        keyChecks.push(annotated);
        groqChecks.push(annotated);
        if (annotated.available) {
          return {
            ok: true,
            provider: "groq",
            activeModel: annotated.model,
            activeKeySlot: entry.slot,
            reason: `Groq synthesis model '${annotated.model}' (key #${entry.slot}) ready (remainingRequests=${annotated.remainingRequests ?? "n/a"}, remainingTokens=${annotated.remainingTokens ?? "n/a"}).`,
            geminiChecks,
            groqChecks,
          };
        }
      }

      // Only fail over to backup Groq key when primary failed due to key/service failure (401/403/5xx/network/timeout), never 429/headroom limits
      const hasRateOrHeadroomFailure = keyChecks.some(
        (c) =>
          c.status === 429 ||
          String(c.reason || "").startsWith("INSUFFICIENT_")
      );
      const hasKeyOrServiceFailure = keyChecks.every(
        (c) =>
          c.status === 401 ||
          c.status === 403 ||
          (c.status >= 500 && c.status <= 599) ||
          c.reason === "NETWORK_ERROR" ||
          c.reason === "TIMEOUT"
      );
      if (hasRateOrHeadroomFailure || !hasKeyOrServiceFailure) {
        break;
      }
    }
  }

  return {
    ok: false,
    provider: "none",
    activeModel: null,
    reason: `Refusing research eval: neither Gemini synthesis (${geminiModels.join(", ")}) nor Groq synthesis (${groqModels.join(", ")}) meets required headroom (minRPD=${minGroqRemainingRequests}, minTPM=${minGroqRemainingTokens}).`,
    geminiChecks,
    groqChecks,
  };
}

export default {
  GEMINI_SYNTHESIS_MODELS,
  GROQ_SYNTHESIS_MODELS,
  probeGeminiSynthesisModel,
  probeGroqSynthesisModel,
  runResearchEvalPreflight,
};
