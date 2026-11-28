/**
 * Item 2 Unit Tests: Eval Preflight Quota Gate & DEGRADED Fallback Run Marking
 * backend/tests/item2_eval_preflight_and_degraded.test.mjs
 */

import assert from "node:assert/strict";
import {
  probeGeminiSynthesisModel,
  probeGroqSynthesisModel,
  runResearchEvalPreflight,
} from "../services/evalPreflight.js";
import { computeRunMetrics, isFallbackSynthesisUsed } from "../behavior-lab/evaluator.mjs";
import { buildSetCRunSummary } from "../behavior-lab/run_set_c.mjs";
import { runThinkingLoop } from "../services/thinkingEngineService.js";

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log("🧪 RUNNING ITEM 2 EVAL PREFLIGHT & DEGRADED RUN TESTS\n");

await test("runResearchEvalPreflight refuses start when all Gemini synthesis models return 429/unavailable and Groq fallback is not opted in", async () => {
  const mockFetch = async () => ({
    ok: false,
    status: 429,
    headers: new Headers(),
    json: async () => ({
      error: {
        status: "RESOURCE_EXHAUSTED",
        message: "Daily limit 20 exceeded",
        details: [
          { violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "20" }] },
          { retryDelay: "52000s" },
        ],
      },
    }),
  });

  const res = await runResearchEvalPreflight({
    questionCount: 10,
    geminiKeys: ["key-a", "key-b"],
    geminiModels: ["gemini-3.5-flash", "gemini-2.5-flash"],
    groqApiKey: "groq-key",
    allowGroqFallback: false,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, false);
  assert.equal(res.provider, "none");
  assert.ok(res.reason.includes("Refusing research eval"));
  assert.equal(res.geminiChecks.length, 4);
  assert.equal(res.geminiChecks[0].quotaValue, "20");
});

await test("runResearchEvalPreflight succeeds when a Gemini synthesis model responds 200 OK", async () => {
  const seen = [];
  const mockFetch = async (url) => {
    seen.push(url);
    if (url.includes("gemini-3.5-flash")) {
      return {
        ok: false,
        status: 429,
        headers: new Headers(),
        json: async () => ({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota hit" } }),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ modelVersion: "gemini-flash-latest" }),
    };
  };

  const res = await runResearchEvalPreflight({
    questionCount: 10,
    geminiKeys: ["secret-key-1"],
    geminiModels: ["gemini-3.5-flash", "gemini-flash-latest"],
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.provider, "gemini");
  assert.equal(res.activeModel, "gemini-flash-latest");
  assert.ok(!res.reason.includes("secret-key-1"), "Must never leak key in preflight reason");
  assert.equal(seen.length, 2);
});

await test("runResearchEvalPreflight refuses Groq synthesis when TPM/RPD headroom is below minimum threshold", async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({
      "x-ratelimit-limit-requests": "1000",
      "x-ratelimit-remaining-requests": "12",
      "x-ratelimit-limit-tokens": "8000",
      "x-ratelimit-remaining-tokens": "1200",
    }),
    json: async () => ({ choices: [{ message: { content: "ok" } }] }),
  });

  const res = await runResearchEvalPreflight({
    questionCount: 10,
    forceGroq: true,
    minGroqRemainingRequests: 30,
    minGroqRemainingTokens: 4000,
    groqApiKey: "groq-secret-key",
    groqModels: ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"],
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, false);
  assert.equal(res.provider, "none");
  assert.equal(res.groqChecks.length, 2);
  assert.ok(res.groqChecks[0].reason.includes("INSUFFICIENT_RPD_HEADROOM"));
});

await test("computeRunMetrics and buildSetCRunSummary mark runs using fallback synthesis as DEGRADED and not scored", () => {
  const records = [
    {
      id: "C001",
      query: "Q1",
      actual_answer: "According to AP News, he will accept results and work with Democrats.",
      taskCompletionStatus: "CLEAN_PASS",
      transportStatus: "HTTP_OK",
      elapsedMs: 3200,
      latencyWaterfall: { synthesis: { success: true, model: "gemini-3.5-flash", provider: "gemini" } },
    },
    {
      id: "C002",
      query: "Q2",
      actual_answer: "He called in to Fox News on Wednesday.",
      taskCompletionStatus: "PARTIAL_PASS",
      transportStatus: "HTTP_OK",
      elapsedMs: 6100,
      fallbackUsed: "SAFE_EVIDENCE_SYNTHESIS",
      degraded: true,
      latencyWaterfall: {
        synthesis: { success: false, fallbackUsed: "SAFE_EVIDENCE_SYNTHESIS", error: "429 RESOURCE_EXHAUSTED" },
      },
    },
  ];

  assert.equal(isFallbackSynthesisUsed(records[0]), false);
  assert.equal(isFallbackSynthesisUsed(records[1]), true);

  const metrics = computeRunMetrics(records);
  assert.equal(metrics.status, "DEGRADED");
  assert.equal(metrics.scored, false);
  assert.equal(metrics.degradedRun, true);
  assert.equal(metrics.fallbackSynthesisCount, 1);
  assert.deepEqual(metrics.fallbackSynthesisIds, ["C002"]);

  const summary = buildSetCRunSummary(records, { totalRequested: 2 });
  assert.equal(summary.status, "DEGRADED");
  assert.equal(summary.scored, false);
  assert.equal(summary.weightedScore, null);
  assert.equal(summary.cleanPassRate, null);
});

await test("computeRunMetrics and buildSetCRunSummary mark healthy non-fallback runs as SCORED with numeric score", () => {
  const healthy = [
    {
      id: "C001",
      actual_answer: "Clean synthesized answer mentioning Reuters.",
      taskCompletionStatus: "CLEAN_PASS",
      transportStatus: "HTTP_OK",
      elapsedMs: 2500,
      latencyWaterfall: { synthesis: { success: true, model: "gemini-3.5-flash", provider: "gemini" } },
    },
  ];
  const summary = buildSetCRunSummary(healthy, { totalRequested: 1 });
  assert.equal(summary.status, "SCORED");
  assert.equal(summary.scored, true);
  assert.equal(summary.weightedScore, "100.0%");
  assert.equal(summary.cleanPassRate, "100.0%");
});

await test("runThinkingLoop propagates degraded=true and fallbackUsed='SAFE_FAST_FALLBACK' on synthesis model failure", async () => {
  const res = await runThinkingLoop({
    query: "How are you doing today?",
    persona: "conversational",
    mode: "FAST",
    effort: "LOW",
    modelCaller: async () => {
      throw new Error("429 RESOURCE_EXHAUSTED");
    },
  });

  assert.equal(res.degraded, true);
  assert.equal(res.fallbackUsed, "SAFE_FAST_FALLBACK");
  assert.equal(res.synthesisMeta?.degraded, true);
  assert.equal(res.latencyWaterfall?.synthesis?.fallbackUsed, "SAFE_FAST_FALLBACK");
});

console.log(`\n📊 ITEM 2 EVAL PREFLIGHT & DEGRADED TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
