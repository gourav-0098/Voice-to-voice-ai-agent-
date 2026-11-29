/**
 * Item 1: Failover Latency, Per-Attempt Timeouts (15-20s), and 60s Provider Circuit Breaker Tests
 * backend/tests/item1_failover_circuit_breaker.test.mjs
 *
 * Tests strictly offline using mocked Gemini/Groq transports (slow hang, 429, 503, upstream abort).
 */

import assert from "node:assert/strict";
import {
  callCognitiveModel,
  COGNITIVE_MODELS,
  PROVIDER_CIRCUIT_BREAKER_MS,
  ATTEMPT_TIMEOUT_MIN_MS,
  ATTEMPT_TIMEOUT_MAX_MS,
  providerCircuitBreakers,
  groqModelCooldowns,
  resolveCognitiveAttemptTimeoutMs,
  isProviderCircuitOpen,
  resetProviderCircuitBreakers,
} from "../services/thinkingEngineService.js";
import { geminiKeyManager } from "../services/geminiKeyManager.js";

let total = 0;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING ITEM 1 FAILOVER LATENCY & 60s CIRCUIT BREAKER UNIT TEST SUITE");
console.log("================================================================================\n");

await test("1. Per-attempt timeouts for planning and synthesis strictly stay within 15s-20s", () => {
  assert.equal(ATTEMPT_TIMEOUT_MIN_MS, 15_000);
  assert.equal(ATTEMPT_TIMEOUT_MAX_MS, 20_000);
  assert.equal(PROVIDER_CIRCUIT_BREAKER_MS, 60_000);

  const voiceSynthTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 350 });
  const planningTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 1200 });
  const researchSynthTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 3500 });
  const longFormSynthTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 5000 });

  for (const [label, val] of [
    ["voice synthesis", voiceSynthTimeout],
    ["planning", planningTimeout],
    ["research synthesis", researchSynthTimeout],
    ["long-form synthesis", longFormSynthTimeout],
  ]) {
    assert.ok(val >= 15_000 && val <= 20_000, `${label} timeout ${val}ms must be within 15000..20000ms`);
  }
});

await test("2. Slow Gemini provider times out quickly, aborts request, fails over to Groq, and opens 60s circuit breaker", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;
  resetProviderCircuitBreakers();

  let geminiAttempts = 0;
  let geminiSignalAborted = false;
  let groqAttempts = 0;

  try {
    process.env.GROQ_API_KEY = "mock_groq_key";

    geminiKeyManager.executeWithFailover = async (op) => {
      const mockClient = {
        models: {
          generateContent: async ({ config }) => {
            geminiAttempts++;
            return await new Promise((_, reject) => {
              config?.abortSignal?.addEventListener("abort", () => {
                geminiSignalAborted = true;
                const e = new Error("ABORTED");
                e.name = "AbortError";
                reject(e);
              }, { once: true });
            });
          },
        },
      };
      return await op(mockClient, "mock_gemini_key_1");
    };

    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        groqAttempts++;
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: "Groq fast synthesis rescue." } }] }),
        };
      }
      return origFetch(url, opts);
    };

    // Call 1: Gemini stalls past attempt timeout -> fast failover to Groq & trips 60s Gemini breaker
    const t0 = performance.now();
    const res1 = await callCognitiveModel({
      systemPrompt: "Synthesize.",
      messages: [{ role: "user", content: "C002 check" }],
      tier: "FAST",
      maxTokens: 3500,
      timeoutMs: 60,
      circuitBreakerMs: 60_000,
    });
    const elapsed1 = performance.now() - t0;

    assert.equal(res1.provider, "groq");
    assert.equal(res1.model, COGNITIVE_MODELS.FAST_REASONER);
    assert.equal(geminiAttempts, 1);
    assert.equal(geminiSignalAborted, true, "Per-attempt timeout must abort underlying Gemini request");
    assert.equal(groqAttempts, 1);
    assert.ok(elapsed1 < 1000, `Expected fast failover (<1000ms for 60ms timeout), got ${elapsed1}ms`);
    assert.equal(isProviderCircuitOpen("gemini"), true, "Gemini 60s circuit breaker must be open");

    // Call 2 immediately after: skips Gemini completely in <5ms, routes straight to Groq
    const t1 = performance.now();
    const res2 = await callCognitiveModel({
      systemPrompt: "Synthesize.",
      messages: [{ role: "user", content: "C003 check" }],
      tier: "FAST",
      maxTokens: 3500,
      timeoutMs: 60,
      circuitBreakerMs: 60_000,
    });
    const elapsed2 = performance.now() - t1;

    assert.equal(res2.provider, "groq");
    assert.equal(geminiAttempts, 1, "Circuit breaker MUST skip Gemini (0 extra attempts)");
    assert.equal(groqAttempts, 2);
    assert.ok(elapsed2 < 200, `Circuit-broken call should skip immediately (<200ms), got ${elapsed2}ms`);

    // Verify 60s expiry cleans up after blockedUntil
    const breakerEntry = providerCircuitBreakers.get("gemini");
    assert.ok(breakerEntry && breakerEntry.blockedUntil - breakerEntry.trippedAt === 60_000);
    assert.equal(isProviderCircuitOpen("gemini", breakerEntry.blockedUntil + 1), false);
  } finally {
    resetProviderCircuitBreakers();
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
    if (origGroqKey !== undefined) process.env.GROQ_API_KEY = origGroqKey;
    else delete process.env.GROQ_API_KEY;
  }
});

await test("3. Mocked Gemini 429 fails over to Groq and opens 60s Gemini circuit breaker", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;
  resetProviderCircuitBreakers();

  let geminiCalls = 0;

  try {
    process.env.GROQ_API_KEY = "mock_groq_key";
    geminiKeyManager.executeWithFailover = async () => {
      geminiCalls++;
      const err = new Error("429 RESOURCE_EXHAUSTED quota exceeded");
      err.status = 429;
      throw err;
    };
    global.fetch = async (url) => {
      if (url.includes("api.groq.com")) {
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: "Groq rescue after 429." } }] }),
        };
      }
      return origFetch(url);
    };

    const r1 = await callCognitiveModel({
      systemPrompt: "Test",
      messages: [{ role: "user", content: "Turn 1" }],
      tier: "FAST",
    });
    assert.equal(r1.provider, "groq");
    assert.equal(geminiCalls, 1);
    assert.equal(isProviderCircuitOpen("gemini"), true);

    const r2 = await callCognitiveModel({
      systemPrompt: "Test",
      messages: [{ role: "user", content: "Turn 2" }],
      tier: "FAST",
    });
    assert.equal(r2.provider, "groq");
    assert.equal(geminiCalls, 1, "Second turn within 60s must skip Gemini after 429");
  } finally {
    resetProviderCircuitBreakers();
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
    if (origGroqKey !== undefined) process.env.GROQ_API_KEY = origGroqKey;
    else delete process.env.GROQ_API_KEY;
  }
});

await test("4. Mocked Gemini 503 fails over fast to Groq on first error without multi-key stall or 60s lockout", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;
  resetProviderCircuitBreakers();

  let modelAttemptCount = 0;

  try {
    process.env.GROQ_API_KEY = "mock_groq_key";
    geminiKeyManager.executeWithFailover = async (op) => {
      const mockClient = {
        models: {
          generateContent: async () => {
            modelAttemptCount++;
            const err = new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}');
            err.status = 503;
            throw err;
          },
        },
      };
      return await op(mockClient, "mock_gemini_key_1");
    };

    global.fetch = async (url) => {
      if (url.includes("api.groq.com")) {
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: "Groq fast failover on 503." } }] }),
        };
      }
      return origFetch(url);
    };

    const res = await callCognitiveModel({
      systemPrompt: "Test",
      messages: [{ role: "user", content: "503 check" }],
      tier: "FAST",
    });
    assert.equal(res.provider, "groq");
    assert.equal(modelAttemptCount, 1, "503 must fail fast on first Gemini attempt without looping fallback models");
    assert.equal(isProviderCircuitOpen("gemini"), false, "Transient 503 should not trip 60s timeout/429 circuit breaker");
  } finally {
    resetProviderCircuitBreakers();
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
    if (origGroqKey !== undefined) process.env.GROQ_API_KEY = origGroqKey;
    else delete process.env.GROQ_API_KEY;
  }
});

await test("5. Mocked Groq 429 & slow timeout fail over to next Groq model / Gemini and trip 60s cooldown/breaker", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;
  resetProviderCircuitBreakers();

  let groqFetchCount = 0;
  let geminiFetchCount = 0;

  try {
    process.env.GROQ_API_KEY = "mock_groq_key";
    geminiKeyManager.executeWithFailover = async () => {
      geminiFetchCount++;
      return { reply: "Gemini rescue reply.", model: "gemini-2.5-flash", provider: "gemini" };
    };

    // First test: 27B returns 429 -> falls back immediately to 20B (succeeds!), cools down 27B for 60s
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        groqFetchCount++;
        const model = JSON.parse(opts.body).model;
        if (model === COGNITIVE_MODELS.FAST_REASONER) {
          return { ok: false, status: 429, text: async () => "rate_limit_exceeded ITPM 7000" };
        }
        return { ok: true, json: async () => ({ choices: [{ message: { content: "20B backup succeeded." } }] }) };
      }
      return origFetch(url, opts);
    };

    const resModelFallback = await callCognitiveModel({
      systemPrompt: "Test",
      messages: [{ role: "user", content: "Test 27B 429" }],
      tier: "FAST_REASONER",
    });
    assert.equal(resModelFallback.provider, "groq");
    assert.equal(resModelFallback.model, COGNITIVE_MODELS.BACKUP_REASONER);
    assert.ok((groqModelCooldowns.get(COGNITIVE_MODELS.FAST_REASONER) || 0) > Date.now() + 45_000, "Groq model cooldown must be ~60s");

    // Second test: Groq hangs -> timeout at 60ms -> fast failover to Gemini + opens 60s Groq breaker
    resetProviderCircuitBreakers();
    groqFetchCount = 0;
    geminiFetchCount = 0;

    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        groqFetchCount++;
        return await new Promise((_, reject) => {
          opts?.signal?.addEventListener("abort", () => {
            const e = new Error("Aborted");
            e.name = "AbortError";
            reject(e);
          }, { once: true });
        });
      }
      return origFetch(url, opts);
    };

    const resSlowGroq = await callCognitiveModel({
      systemPrompt: "Planning prompt",
      messages: [{ role: "user", content: "Plan query" }],
      tier: "REASONING",
      timeoutMs: 60,
      circuitBreakerMs: 60_000,
    });
    assert.equal(resSlowGroq.provider, "gemini");
    assert.equal(groqFetchCount, 1, "Slow Groq timeout should immediately fail over without retrying extra Groq models");
    assert.equal(geminiFetchCount, 1);
    assert.equal(isProviderCircuitOpen("groq"), true, "Slow Groq timeout must open 60s Groq circuit breaker");

    // Third call in REASONING tier skips Groq completely while breaker is open
    const resCircuitSkip = await callCognitiveModel({
      systemPrompt: "Planning prompt",
      messages: [{ role: "user", content: "Plan query 2" }],
      tier: "REASONING",
      timeoutMs: 60,
      circuitBreakerMs: 60_000,
    });
    assert.equal(resCircuitSkip.provider, "gemini");
    assert.equal(groqFetchCount, 1, "Groq circuit breaker must skip Groq for subsequent call");
    assert.equal(geminiFetchCount, 2);
  } finally {
    resetProviderCircuitBreakers();
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
    if (origGroqKey !== undefined) process.env.GROQ_API_KEY = origGroqKey;
    else delete process.env.GROQ_API_KEY;
  }
});

await test("6. Upstream AbortSignal (planner/client abort) exits immediately without tripping circuit breaker", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  resetProviderCircuitBreakers();

  const upstream = new AbortController();
  let calls = 0;

  try {
    geminiKeyManager.executeWithFailover = async (op) => {
      const mockClient = {
        models: {
          generateContent: async ({ config }) => {
            calls++;
            return await new Promise((_, reject) => {
              config?.abortSignal?.addEventListener("abort", () => {
                const e = new Error("ABORTED");
                e.name = "AbortError";
                reject(e);
              }, { once: true });
            });
          },
        },
      };
      return await op(mockClient, "k1");
    };

    setTimeout(() => upstream.abort(), 35);
    await assert.rejects(
      async () => {
        await callCognitiveModel({
          systemPrompt: "Plan",
          messages: [{ role: "user", content: "Query" }],
          tier: "FAST",
          signal: upstream.signal,
          timeoutMs: 15_000,
        });
      },
      (err) => err.name === "AbortError" || err.message === "OPERATION_ABORTED"
    );

    assert.equal(calls, 1);
    assert.equal(isProviderCircuitOpen("gemini"), false, "Upstream cancellation must NOT trip 60s provider circuit breaker");
  } finally {
    resetProviderCircuitBreakers();
    geminiKeyManager.executeWithFailover = origExecute;
  }
});

console.log("\n================================================================================");
console.log(`📊 ITEM 1 FAILOVER & CIRCUIT BREAKER SUMMARY: ${passed}/${total} PASSED (${failed} FAILED)`);
console.log("================================================================================");
