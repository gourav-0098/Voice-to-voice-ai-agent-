/**
 * Failover, Streaming Timeouts (TTFT + Inter-Chunk Stall), and 2-in-30s Circuit Breaker Tests
 * backend/tests/item1_failover_circuit_breaker.test.mjs
 *
 * Strictly offline using mocked transports to test:
 * 1. Non-streaming generous caps (25s-35s) vs streaming TTFT (8-10s) and chunk stall (5s) timeouts.
 * 2. Circuit breaker stays CLOSED after 1 failure and opens ONLY after 2 failures within 30s,
 *    logging provider, reason, and duration.
 * 3. Protections apply across thinkingEngineService.js, aiService.js, and streamingVoiceService.js.
 * 4. Timeouts NEVER trigger GROQ_API_KEY2 failover; they fall through to the next provider.
 */

import assert from "node:assert/strict";
import {
  callCognitiveModel,
  COGNITIVE_MODELS,
  PROVIDER_CIRCUIT_BREAKER_MS,
  CIRCUIT_FAILURE_WINDOW_MS,
  CIRCUIT_FAILURE_THRESHOLD,
  ATTEMPT_TIMEOUT_MIN_MS,
  ATTEMPT_TIMEOUT_MAX_MS,
  providerCircuitBreakers,
  groqModelCooldowns,
  resolveCognitiveAttemptTimeoutMs,
  isProviderCircuitOpen,
  resetProviderCircuitBreakers,
} from "../services/thinkingEngineService.js";
import {
  STREAM_TTFT_MIN_MS,
  STREAM_TTFT_MAX_MS,
  STREAM_TTFT_TIMEOUT_MS,
  STREAM_CHUNK_STALL_TIMEOUT_MS,
  CIRCUIT_FAILURE_WINDOW_MS as RESILIENCE_WINDOW_MS,
  recordProviderFailure,
} from "../services/providerResilience.js";
import { generateAIResponse } from "../services/aiService.js";
import { streamVoiceResponse } from "../services/streamingVoiceService.js";
import { geminiKeyManager } from "../services/geminiKeyManager.js";
import { groqKeyManager } from "../services/groqKeyManager.js";

let total = 0;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  total++;
  const origK1 = process.env.GROQ_API_KEY;
  const origK2 = process.env.GROQ_API_KEY2;
  try {
    resetProviderCircuitBreakers();
    groqKeyManager.resetKeyHealth();
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    process.exitCode = 1;
  } finally {
    resetProviderCircuitBreakers();
    groqKeyManager.resetKeyHealth();
    if (origK1 !== undefined) process.env.GROQ_API_KEY = origK1;
    else delete process.env.GROQ_API_KEY;
    if (origK2 !== undefined) process.env.GROQ_API_KEY2 = origK2;
    else delete process.env.GROQ_API_KEY2;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STREAMING TIMEOUTS, CIRCUIT BREAKER & FAILOVER UNIT TEST SUITE");
console.log("================================================================================\n");

await test("1. Timeout policies: streaming uses 8-10s TTFT + 5s stall; non-streaming keeps generous 25s-35s cap", () => {
  assert.ok(STREAM_TTFT_TIMEOUT_MS >= STREAM_TTFT_MIN_MS && STREAM_TTFT_TIMEOUT_MS <= STREAM_TTFT_MAX_MS);
  assert.equal(STREAM_TTFT_MIN_MS, 8_000);
  assert.equal(STREAM_TTFT_MAX_MS, 10_000);
  assert.equal(STREAM_CHUNK_STALL_TIMEOUT_MS, 5_000);
  assert.equal(CIRCUIT_FAILURE_THRESHOLD, 2);
  assert.equal(CIRCUIT_FAILURE_WINDOW_MS, 30_000);
  assert.equal(PROVIDER_CIRCUIT_BREAKER_MS, 60_000);
  assert.equal(ATTEMPT_TIMEOUT_MIN_MS, 25_000);
  assert.equal(ATTEMPT_TIMEOUT_MAX_MS, 35_000);

  const voiceTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 350 });
  const planningTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 1200 });
  const synthesisTimeout = resolveCognitiveAttemptTimeoutMs({ maxTokens: 3500 });

  assert.equal(voiceTimeout, 25_000);
  assert.equal(planningTimeout, 25_000);
  assert.equal(synthesisTimeout, 35_000);
});

await test("2. Single-failure case keeps breaker CLOSED; 2nd failure within 30s opens 60s breaker with structured log", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;
  const origWarn = console.warn;
  const warnLogs = [];
  console.warn = (...args) => {
    warnLogs.push(args.join(" "));
    origWarn(...args);
  };

  let geminiAttempts = 0;
  let geminiSignalAborted = false;
  let groqAttempts = 0;

  try {
    process.env.GROQ_API_KEY = "mock_groq_key_1";
    delete process.env.GROQ_API_KEY2;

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
          json: async () => ({ choices: [{ message: { content: "Groq rescued after Gemini timeout." } }] }),
        };
      }
      return origFetch(url, opts);
    };

    // Failure #1: Gemini stalls past attempt timeout -> falls over to Groq, breaker STAYS CLOSED
    const r1 = await callCognitiveModel({
      systemPrompt: "Synthesize.",
      messages: [{ role: "user", content: "Turn 1" }],
      tier: "FAST",
      timeoutMs: 50,
    });
    assert.equal(r1.provider, "groq");
    assert.equal(geminiAttempts, 1);
    assert.equal(geminiSignalAborted, true);
    assert.equal(isProviderCircuitOpen("gemini"), false, "Single failure must NOT open circuit breaker");

    // Failure #2 within 30s: Gemini stalls again -> breaker OPENS for 60s with provider/reason/duration log
    const r2 = await callCognitiveModel({
      systemPrompt: "Synthesize.",
      messages: [{ role: "user", content: "Turn 2" }],
      tier: "FAST",
      timeoutMs: 50,
    });
    assert.equal(r2.provider, "groq");
    assert.equal(geminiAttempts, 2);
    assert.equal(isProviderCircuitOpen("gemini"), true, "2nd failure within 30s MUST open circuit breaker");
    const tripLog = warnLogs.find((l) => l.includes("[CIRCUIT BREAKER TRIP]"));
    assert.ok(tripLog && tripLog.includes("provider=gemini") && tripLog.includes("reason=timeout") && tripLog.includes("duration=60000ms"), `Expected structured trip log, got: ${tripLog}`);

    // Call #3: skips Gemini immediately (0 extra Gemini calls)
    const r3 = await callCognitiveModel({
      systemPrompt: "Synthesize.",
      messages: [{ role: "user", content: "Turn 3" }],
      tier: "FAST",
      timeoutMs: 50,
    });
    assert.equal(r3.provider, "groq");
    assert.equal(geminiAttempts, 2, "Open circuit breaker must skip Gemini completely");
    assert.equal(groqAttempts, 3);

    // Failures >30s apart stay CLOSED
    resetProviderCircuitBreakers();
    const t0 = 1_000_000;
    const f1 = recordProviderFailure("gemini", { reason: "timeout", now: t0 });
    const f2 = recordProviderFailure("gemini", { reason: "timeout", now: t0 + RESILIENCE_WINDOW_MS + 100 });
    assert.equal(f1.tripped, false);
    assert.equal(f2.tripped, false, "Failures spaced >30s apart must NOT trip breaker");
    assert.equal(isProviderCircuitOpen("gemini", t0 + RESILIENCE_WINDOW_MS + 101), false);
  } finally {
    console.warn = origWarn;
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
  }
});

await test("3. Streaming slow-first-token timeout (TTFT): aborts stream, does NOT call Key #2, falls through to Gemini, trips only on 2nd failure", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;

  const seenGroqKeys = [];
  let geminiCalls = 0;

  try {
    process.env.GROQ_API_KEY = "mock-groq-stream-key-1";
    process.env.GROQ_API_KEY2 = "mock-groq-stream-key-2";

    geminiKeyManager.executeWithFailover = async () => {
      geminiCalls++;
      return { reply: "Gemini rescued slow-first-token stream.", model: "gemini-2.5-flash" };
    };

    // Mock Groq returning headers immediately then stalling before any token chunk arrives
    const neverStream = () => ({
      ok: true,
      body: new ReadableStream({
        start() {
          // Intentionally never enqueue tokens so TTFT fires
        },
      }),
    });

    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        seenGroqKeys.push(opts.headers.Authorization.replace("Bearer ", ""));
        return neverStream();
      }
      return origFetch(url, opts);
    };

    // Attempt 1 (TTFT fires at 70ms): falls over to Gemini, Key #2 NOT touched, breaker STILL closed
    const s1 = await streamVoiceResponse({
      prompt: "First slow TTFT stream",
      forceGroq: true,
      skipAudio: true,
      ttftTimeoutMs: 70,
      chunkStallTimeoutMs: 50,
    });
    assert.equal(s1.provider, "gemini");
    assert.equal(s1.fullText, "Gemini rescued slow-first-token stream.");
    assert.deepEqual(seenGroqKeys, ["mock-groq-stream-key-1"], "TTFT timeout MUST NOT trigger Key #2 failover");
    assert.equal(isProviderCircuitOpen("groq"), false, "Single TTFT failure keeps Groq breaker closed");
    assert.equal(geminiCalls, 1);

    // Attempt 2 within 30s -> opens Groq breaker (2/2)
    const s2 = await streamVoiceResponse({
      prompt: "Second slow TTFT stream",
      forceGroq: true,
      skipAudio: true,
      ttftTimeoutMs: 70,
      chunkStallTimeoutMs: 50,
    });
    assert.equal(s2.provider, "gemini");
    assert.deepEqual(seenGroqKeys, ["mock-groq-stream-key-1", "mock-groq-stream-key-1"]);
    assert.equal(isProviderCircuitOpen("groq"), true, "2nd TTFT failure in 30s must open Groq breaker");

    // Attempt 3 skips Groq completely via open circuit breaker
    const s3 = await streamVoiceResponse({
      prompt: "Circuit open stream",
      forceGroq: true,
      skipAudio: true,
      ttftTimeoutMs: 70,
      chunkStallTimeoutMs: 50,
    });
    assert.equal(s3.provider, "gemini");
    assert.equal(seenGroqKeys.length, 2, "Open breaker must skip Groq streaming completely");
    assert.equal(geminiCalls, 3);
  } finally {
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
  }
});

await test("4. Streaming stall-mid-stream (5s inter-chunk) & long healthy streaming (> TTFT cap in total)", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;
  const encoder = new TextEncoder();

  const seenGroqKeys = [];
  let geminiCalls = 0;

  try {
    process.env.GROQ_API_KEY = "mock-groq-stall-key-1";
    process.env.GROQ_API_KEY2 = "mock-groq-stall-key-2";

    geminiKeyManager.executeWithFailover = async () => {
      geminiCalls++;
      return { reply: "Gemini completed stalled mid-stream response.", model: "gemini-2.5-flash" };
    };

    // Part A: First token arrives fast (15ms < 90ms TTFT), then stream stalls >60ms inter-chunk cap -> falls over to Gemini, ZERO Key #2
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        seenGroqKeys.push(opts.headers.Authorization.replace("Bearer ", ""));
        return {
          ok: true,
          body: new ReadableStream({
            start(controller) {
              setTimeout(() => {
                try {
                  controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Partial start "}}]}\n\n'));
                } catch {}
              }, 15);
              // Then hang silently past 60ms chunkStallTimeoutMs
            },
          }),
        };
      }
      return origFetch(url, opts);
    };

    const stalledRes = await streamVoiceResponse({
      prompt: "Tell me a story",
      forceGroq: true,
      skipAudio: true,
      ttftTimeoutMs: 90,
      chunkStallTimeoutMs: 60,
    });
    assert.equal(stalledRes.provider, "gemini");
    assert.equal(stalledRes.fullText, "Gemini completed stalled mid-stream response.");
    assert.deepEqual(seenGroqKeys, ["mock-groq-stall-key-1"], "Mid-stream stall MUST NOT trigger Key #2 failover");
    assert.equal(isProviderCircuitOpen("groq"), false, "Single stall keeps breaker closed");
    assert.equal(geminiCalls, 1);

    // Part B: Active multi-chunk stream lasts 160ms total (> 90ms TTFT!), with each chunk spaced 35ms apart (< 60ms stall limit) -> completes cleanly!
    resetProviderCircuitBreakers();
    global.fetch = async (url) => {
      if (url.includes("api.groq.com")) {
        return {
          ok: true,
          body: new ReadableStream({
            start(controller) {
              const chunks = [
                { delay: 20, text: "First part, " },
                { delay: 55, text: "second part, " },
                { delay: 90, text: "third part, " },
                { delay: 125, text: "final part." },
              ];
              for (const c of chunks) {
                setTimeout(() => {
                  try {
                    controller.enqueue(encoder.encode(`data: {"choices":[{"delta":{"content":${JSON.stringify(c.text)}}}]}\n\n`));
                  } catch {}
                }, c.delay);
              }
              setTimeout(() => {
                try {
                  controller.enqueue(encoder.encode("data: [DONE]\n\n"));
                  controller.close();
                } catch {}
              }, 155);
            },
          }),
        };
      }
      return origFetch(url);
    };

    const healthyLongStream = await streamVoiceResponse({
      prompt: "Long healthy stream",
      forceGroq: true,
      skipAudio: true,
      ttftTimeoutMs: 90,
      chunkStallTimeoutMs: 60,
    });
    assert.equal(healthyLongStream.provider, "groq");
    assert.equal(healthyLongStream.fullText, "First part, second part, third part, final part.");
  } finally {
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
  }
});

await test("5. aiService.js voice calls share non-streaming timeout, no-Key2 timeout rule, and 2-failure breaker", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
  const origFetch = global.fetch;

  const groqKeysUsed = [];
  let geminiCalls = 0;

  try {
    process.env.GROQ_API_KEY = "mock-groq-voice-key-1";
    process.env.GROQ_API_KEY2 = "mock-groq-voice-key-2";

    geminiKeyManager.executeWithFailover = async () => {
      geminiCalls++;
      return { reply: "Gemini rescued timed-out Groq voice call.", model: "gemini-flash-latest" };
    };

    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        groqKeysUsed.push(opts.headers.Authorization.replace("Bearer ", ""));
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

    // Call 1 (forceGroq=true) hangs -> timeout -> NO Key #2 retry, failure 1/2 recorded
    const v1 = await generateAIResponse({
      prompt: "Voice turn 1",
      forceGroq: true,
      timeoutMs: 50,
    });
    assert.equal(v1.provider, "fallback");
    assert.deepEqual(groqKeysUsed, ["mock-groq-voice-key-1"], "Voice timeout MUST NOT fail over to Key #2");
    assert.equal(isProviderCircuitOpen("groq"), false);

    // Call 2 within 30s -> trips Groq breaker (2/2)
    await generateAIResponse({
      prompt: "Voice turn 2",
      forceGroq: true,
      timeoutMs: 50,
    });
    assert.equal(isProviderCircuitOpen("groq"), true, "2nd voice timeout within 30s must trip Groq breaker");

    // Call 3 skips Groq instantly without hitting fetch
    await generateAIResponse({
      prompt: "Voice turn 3",
      forceGroq: true,
      timeoutMs: 50,
    });
    assert.equal(groqKeysUsed.length, 2, "Open breaker in aiService.js must skip Groq immediately");
    assert.equal(geminiCalls, 0);
  } finally {
    geminiKeyManager.executeWithFailover = origExecute;
    global.fetch = origFetch;
  }
});

await test("6. Upstream AbortSignal cancellation exits immediately without opening circuit breaker", async () => {
  const origExecute = geminiKeyManager.executeWithFailover;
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
                const e = new Error("Client disconnected");
                e.name = "AbortError";
                reject(e);
              }, { once: true });
            });
          },
        },
      };
      return await op(mockClient, "mock_key");
    };

    setTimeout(() => upstream.abort(), 30);

    await assert.rejects(
      () =>
        callCognitiveModel({
          systemPrompt: "Test",
          messages: [{ role: "user", content: "Abort test" }],
          tier: "FAST",
          signal: upstream.signal,
          timeoutMs: 2000,
        }),
      (err) => err?.name === "AbortError" || err?.message === "OPERATION_ABORTED"
    );

    assert.equal(calls, 1);
    assert.equal(isProviderCircuitOpen("gemini"), false);
  } finally {
    geminiKeyManager.executeWithFailover = origExecute;
  }
});

console.log("\n================================================================================");
console.log(`📊 FOLLOW-UP 1 STREAMING & BREAKER SUMMARY: ${passed}/${total} PASSED (${failed} FAILED)`);
console.log("================================================================================");
