import test from "node:test";
import assert from "node:assert/strict";
import deepgramTts, {
  resetDeepgramTtsCircuitBreaker,
  getDeepgramTtsCircuitState,
} from "../services/deepgramTtsService.js";

test("[MOCKED] Deepgram healthy returns audio/wav and resets breaker", async () => {
  resetDeepgramTtsCircuitBreaker();
  const prevFetch = globalThis.fetch;
  const prevKey = process.env.DEEPGRAM_API_KEY;
  process.env.DEEPGRAM_API_KEY = "mock-dg-key";
  globalThis.fetch = async () => ({
    ok: true,
    headers: new Headers({ "dg-model-name": "alexis", "dg-model-uuid": "u1", "dg-request-id": "r1" }),
    arrayBuffer: async () => new TextEncoder().encode("RIFF_MOCK_WAV").buffer,
  });
  try {
    const t0 = performance.now();
    const res = await deepgramTts.generateSpeech("Hello world", "flux-alexis-en");
    const ms = Math.round(performance.now() - t0);
    assert.ok(res && res.format === "audio/wav" && res.ttsSource === "deepgram");
    assert.equal(getDeepgramTtsCircuitState().open, false);
    console.log(`[MOCKED] Deepgram healthy TTFA=${ms}ms`);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.DEEPGRAM_API_KEY;
    else process.env.DEEPGRAM_API_KEY = prevKey;
  }
});

test("[MOCKED] Deepgram forced timeout (50ms) and forced 503 error trip 2-failure breaker for 60s", async () => {
  resetDeepgramTtsCircuitBreaker();
  const prevFetch = globalThis.fetch;
  const prevKey = process.env.DEEPGRAM_API_KEY;
  const prevTimeout = process.env.DEEPGRAM_TTS_TIMEOUT_MS;
  process.env.DEEPGRAM_API_KEY = "mock-dg-key";
  process.env.DEEPGRAM_TTS_TIMEOUT_MS = "50";

  let fetchCalls = 0;
  globalThis.fetch = async (_url, init) => {
    fetchCalls++;
    if (fetchCalls === 1) {
      return new Promise((_, reject) => {
        const keepAlive = setTimeout(() => reject(new Error("Fallback timeout")), 1000);
        init.signal?.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          const err = new Error("Aborted");
          err.name = "TimeoutError";
          reject(err);
        });
      });
    }
    return { ok: false, status: 503, text: async () => "Service Unavailable" };
  };

  try {
    const t1 = performance.now();
    await deepgramTts.generateSpeech("First timeout", "flux-alexis-en");
    const ms1 = Math.round(performance.now() - t1);
    assert.equal(getDeepgramTtsCircuitState().open, false);

    const t2 = performance.now();
    await deepgramTts.generateSpeech("Second failure", "flux-alexis-en");
    const ms2 = Math.round(performance.now() - t2);
    assert.equal(getDeepgramTtsCircuitState().open, true);

    const callsBeforeOpen = fetchCalls;
    await deepgramTts.generateSpeech("While breaker open", "flux-alexis-en");
    assert.equal(fetchCalls, callsBeforeOpen, "Deepgram fetch must be skipped when breaker is open");
    console.log(`[MOCKED] Forced timeout=${ms1}ms, forced error=${ms2}ms`);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.DEEPGRAM_API_KEY;
    else process.env.DEEPGRAM_API_KEY = prevKey;
    if (prevTimeout === undefined) delete process.env.DEEPGRAM_TTS_TIMEOUT_MS;
    else process.env.DEEPGRAM_TTS_TIMEOUT_MS = prevTimeout;
    resetDeepgramTtsCircuitBreaker();
  }
});

test("[MOCKED] Caller AbortSignal (barge-in) cancels immediately and returns null", async () => {
  resetDeepgramTtsCircuitBreaker();
  const ac = new AbortController();
  ac.abort();
  const res = await deepgramTts.generateSpeech("Should cancel", "flux-alexis-en", { signal: ac.signal });
  assert.equal(res, null);
});
