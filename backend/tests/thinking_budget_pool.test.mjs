import assert from "node:assert/strict";
import { geminiKeyManager } from "../services/geminiKeyManager.js";
import { COGNITIVE_MODELS, STABLE_GEMINI_FALLBACKS } from "../services/thinkingEngineService.js";

/**
 * Standalone verification for `thinkingConfig: { thinkingBudget: 0 }`
 * across all Gemini models configured/used in backend services.
 *
 * Run:
 *   node backend/tests/thinking_budget_pool.test.mjs
 */

const GEMINI_POOL_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-2.5-flash",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
];

const REQUEST_TIMEOUT_MS = 25000;

const FACTUAL_PROMPTS = [
  {
    id: 1,
    prompt: "What is the capital of Australia, and briefly why was it chosen?",
    expected: /\bcanberra\b/i,
  },
  {
    id: 2,
    prompt: "What is the chemical symbol for gold and its atomic number?",
    expected: /\bau\b/i,
  },
  {
    id: 3,
    prompt: "Who wrote the dystopian novel 1984, and when was it published?",
    expected: /\borwell\b/i,
  },
  {
    id: 4,
    prompt: "What is the boiling point of water at standard sea-level atmospheric pressure in Celsius and Fahrenheit?",
    expected: /\b100\b/,
  },
  {
    id: 5,
    prompt: "Which planet in our solar system is closest to the Sun, and roughly how long is its year?",
    expected: /\bmercury\b/i,
  },
  {
    id: 6,
    prompt: "In what year did the Apollo 11 mission first land humans on the Moon, and who was first to step onto it?",
    expected: /\b1969\b/,
  },
  {
    id: 7,
    prompt: "What is the square root of 144, and why?",
    expected: /\b12\b/,
  },
  {
    id: 8,
    prompt: "What gas do plants primarily absorb from the atmosphere for photosynthesis, and what gas do they release?",
    expected: /carbon dioxide|co2/i,
  },
  {
    id: 9,
    prompt: "Who painted the Mona Lisa, and which museum houses it today?",
    expected: /da vinci|leonardo/i,
  },
  {
    id: 10,
    prompt: "What is the largest organ of the human body, and what is its main function?",
    expected: /\bskin\b/i,
  },
];

async function generateWithTimeout(model, contents, config, timeoutMs = REQUEST_TIMEOUT_MS) {
  return await geminiKeyManager.executeWithFailover(async (client) => {
    const controller = new AbortController();
    let timer;
    try {
      const reqPromise = client.models.generateContent({
        model,
        contents,
        config: {
          ...config,
          abortSignal: controller.signal,
        },
      });
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`TIMEOUT: ${model} exceeded ${timeoutMs}ms`));
        }, timeoutMs);
      });
      return await Promise.race([reqPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  });
}

async function runPoolCompatibilityTest() {
  console.log("\n============================================================");
  console.log("PART A: thinkingBudget: 0 compatibility across Gemini model pool");
  console.log("============================================================");

  const results = [];

  for (const model of GEMINI_POOL_MODELS) {
    const t0 = Date.now();
    try {
      const response = await generateWithTimeout(
        model,
        "What is the capital of Japan? Reply in one short sentence.",
        {
          maxOutputTokens: 100,
          temperature: 0.2,
          thinkingConfig: { thinkingBudget: 0 },
        }
      );

      const latencyMs = Date.now() - t0;
      const candidate = response?.candidates?.[0];
      const finishReason = candidate?.finishReason || "UNKNOWN";
      const usage = response?.usageMetadata || {};
      const thoughtsTokenCount = usage.thoughtsTokenCount ?? null;
      const candidatesTokenCount = usage.candidatesTokenCount ?? null;
      const text = (response?.text || candidate?.content?.parts?.[0]?.text || "").trim();

      const thoughtsOk = thoughtsTokenCount === null || thoughtsTokenCount === 0;
      const hasTokyo = /\btokyo\b/i.test(text);
      const passed = Boolean(text) && thoughtsOk;

      results.push({
        model,
        status: passed ? "PASS" : "FAIL",
        httpOk: true,
        thoughtsTokenCount,
        candidatesTokenCount,
        finishReason,
        latencyMs,
        textPreview: text.slice(0, 80),
        error: null,
      });

      console.log(
        `[${passed ? "PASS" : "FAIL"}] ${model} | latency=${latencyMs}ms | thoughts=${thoughtsTokenCount} | outTokens=${candidatesTokenCount} | finish=${finishReason} | tokyo=${hasTokyo} | "${text.slice(0, 70)}"`
      );
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const msg = String(err?.message || err);
      const status = err?.status || (msg.match(/\b(400|403|404|429|500|503)\b/)?.[1] ?? "ERR");

      // If 400 INVALID_ARGUMENT, probe once without thinkingConfig to confirm if thinkingBudget: 0 caused it
      let withoutBudgetStatus = null;
      if (String(status) === "400") {
        try {
          const probe = await generateWithTimeout(
            model,
            "What is the capital of Japan? Reply in one short sentence.",
            { maxOutputTokens: 100, temperature: 0.2 }
          );
          const probeThoughts = probe?.usageMetadata?.thoughtsTokenCount ?? null;
          withoutBudgetStatus = `OK without thinkingBudget:0 (thoughts=${probeThoughts})`;
        } catch (probeErr) {
          withoutBudgetStatus = `Also failed without thinkingBudget:0 (${String(probeErr?.message || probeErr).slice(0, 80)})`;
        }
      }

      results.push({
        model,
        status: "FAIL",
        httpOk: false,
        thoughtsTokenCount: null,
        candidatesTokenCount: null,
        finishReason: null,
        latencyMs,
        textPreview: "",
        error: `${status}: ${msg}${withoutBudgetStatus ? ` | Probe: ${withoutBudgetStatus}` : ""}`,
      });
      console.log(
        `[FAIL] ${model} | latency=${latencyMs}ms | error=${status}: ${msg.slice(0, 140)}${withoutBudgetStatus ? ` | Probe: ${withoutBudgetStatus}` : ""}`
      );
    }
  }

  return results;
}

async function runPromptCase(model, item, useThinkingZero) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const t0 = Date.now();
    const config = {
      maxOutputTokens: 220,
      temperature: 0.2,
    };
    if (useThinkingZero) {
      config.thinkingConfig = { thinkingBudget: 0 };
    }

    try {
      const response = await generateWithTimeout(model, item.prompt, config);
      const latencyMs = Date.now() - t0;
      const candidate = response?.candidates?.[0];
      const finishReason = candidate?.finishReason || "UNKNOWN";
      const usage = response?.usageMetadata || {};
      const thoughtsTokenCount = usage.thoughtsTokenCount ?? 0;
      const candidatesTokenCount = usage.candidatesTokenCount ?? 0;
      const text = (response?.text || candidate?.content?.parts?.[0]?.text || "").trim();
      const accurate = item.expected.test(text);
      const truncated = finishReason === "MAX_TOKENS";

      return {
        id: item.id,
        accurate,
        truncated,
        finishReason,
        thoughtsTokenCount,
        candidatesTokenCount,
        charLength: text.length,
        latencyMs,
        text,
      };
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || "");
      const isTimeout = msg.includes("TIMEOUT");
      const isRateLimit = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
      const isUnavailable = msg.includes("503") || msg.includes("UNAVAILABLE");
      if (attempt < 3 && (isTimeout || isUnavailable)) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      if (attempt < 3 && isRateLimit) {
        const delayMatch = msg.match(/retryDelay":"(\d+)s"/);
        const waitSec = delayMatch ? Math.min(65, Number(delayMatch[1]) + 2) : 40;
        console.log(`  ⏳ Rate limit (429) on prompt #${item.id}, waiting ${waitSec}s before retry...`);
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function runQualityComparisonTest(poolResults) {
  console.log("\n============================================================");
  console.log("PART B: 10 Factual FAST Prompts (thinkingBudget: 0 vs default)");
  console.log("============================================================");

  const passingModels = new Set(poolResults.filter((r) => r.status === "PASS").map((r) => r.model));
  const preferredOrder = [
    COGNITIVE_MODELS.FAST_MODEL,
    "gemini-3.1-flash-lite",
    ...STABLE_GEMINI_FALLBACKS,
    ...GEMINI_POOL_MODELS,
  ];
  const targetModel = preferredOrder.find((m) => passingModels.has(m));

  if (!targetModel) {
    throw new Error("No passing Gemini model available from Part A to run Part B.");
  }

  console.log(`Target FAST model for Part B: ${targetModel} (maxOutputTokens=220)\n`);

  const withBudgetZero = [];
  const withoutBudgetZero = [];

  for (const item of FACTUAL_PROMPTS) {
    const resZero = await runPromptCase(targetModel, item, true);
    const resDefault = await runPromptCase(targetModel, item, false);
    withBudgetZero.push(resZero);
    withoutBudgetZero.push(resDefault);

    console.log(
      `Prompt #${item.id}:` +
        `\n  [budget=0 ] acc=${resZero.accurate} | trunc=${resZero.truncated} (${resZero.finishReason}) | thoughts=${resZero.thoughtsTokenCount} | outTok=${resZero.candidatesTokenCount} | len=${resZero.charLength}c | ${resZero.latencyMs}ms` +
        `\n  [default  ] acc=${resDefault.accurate} | trunc=${resDefault.truncated} (${resDefault.finishReason}) | thoughts=${resDefault.thoughtsTokenCount} | outTok=${resDefault.candidatesTokenCount} | len=${resDefault.charLength}c | ${resDefault.latencyMs}ms`
    );
  }

  const summarize = (arr) => {
    const total = arr.length;
    const accurateCount = arr.filter((r) => r.accurate).length;
    const truncatedCount = arr.filter((r) => r.truncated).length;
    const avgThoughts = (arr.reduce((s, r) => s + r.thoughtsTokenCount, 0) / total).toFixed(1);
    const avgChars = (arr.reduce((s, r) => s + r.charLength, 0) / total).toFixed(1);
    const avgOutTokens = (arr.reduce((s, r) => s + r.candidatesTokenCount, 0) / total).toFixed(1);
    const avgLatencyMs = Math.round(arr.reduce((s, r) => s + r.latencyMs, 0) / total);
    return { total, accurateCount, truncatedCount, avgThoughts, avgChars, avgOutTokens, avgLatencyMs };
  };

  const sumZero = summarize(withBudgetZero);
  const sumDefault = summarize(withoutBudgetZero);

  console.log("\n--- PART B SUMMARY ---");
  console.log(`Model: ${targetModel}`);
  console.log(
    `WITH thinkingBudget: 0    => accuracy=${sumZero.accurateCount}/${sumZero.total}, truncated=${sumZero.truncatedCount}/${sumZero.total}, avgThoughts=${sumZero.avgThoughts}, avgOutTokens=${sumZero.avgOutTokens}, avgChars=${sumZero.avgChars}, avgLatency=${sumZero.avgLatencyMs}ms`
  );
  console.log(
    `WITHOUT thinkingBudget: 0 => accuracy=${sumDefault.accurateCount}/${sumDefault.total}, truncated=${sumDefault.truncatedCount}/${sumDefault.total}, avgThoughts=${sumDefault.avgThoughts}, avgOutTokens=${sumDefault.avgOutTokens}, avgChars=${sumDefault.avgChars}, avgLatency=${sumDefault.avgLatencyMs}ms`
  );

  return { targetModel, sumZero, sumDefault };
}

async function main() {
  const keys = geminiKeyManager.getKeys();
  console.log(`Active Gemini API keys in pool: ${keys.length}`);
  assert.ok(keys.length > 0, "Expected at least 1 Gemini API key in environment.");

  const poolResults = await runPoolCompatibilityTest();
  const qualitySummary = await runQualityComparisonTest(poolResults);

  console.log("\n============================================================");
  console.log("FINAL ASSERTIONS");
  console.log("============================================================");
  const failedPool = poolResults.filter((r) => r.status !== "PASS");
  console.log(`Pool models tested: ${poolResults.length}, Passed: ${poolResults.length - failedPool.length}, Failed: ${failedPool.length}`);
  if (failedPool.length > 0) {
    console.log("Failed models:", failedPool.map((f) => `${f.model} (${f.error})`).join("; "));
  }
  assert.equal(failedPool.length, 0, `Expected all pool models to support thinkingBudget: 0, but ${failedPool.length} failed.`);
  assert.ok(qualitySummary.sumZero.accurateCount >= 9, `Expected >= 9/10 accuracy with thinkingBudget: 0, got ${qualitySummary.sumZero.accurateCount}/10`);
  console.log("ALL CHECKS PASSED.");
}

main().catch((err) => {
  console.error("\nTEST RUN FAILED:", err);
  process.exitCode = 1;
});
