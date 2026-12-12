import test from "node:test";
import assert from "node:assert/strict";
import deepgramTts from "../services/deepgramTtsService.js";

test("deepgramTts.generateSpeech: returns Deepgram audio on 200 OK", async () => {
  const prevFetch = globalThis.fetch;
  const prevKey = process.env.DEEPGRAM_API_KEY;
  process.env.DEEPGRAM_API_KEY = "mock-dg-key";
  globalThis.fetch = async () => ({
    ok: true,
    headers: new Headers({ "dg-model-name": "alexis", "dg-model-uuid": "uuid-1", "dg-request-id": "req-1" }),
    arrayBuffer: async () => new TextEncoder().encode("RIFF_MOCK_AUDIO").buffer,
  });
  try {
    const res = await deepgramTts.generateSpeech("Hello world", "flux-alexis-en");
    assert.ok(res);
    assert.equal(res.format, "audio/wav");
    assert.ok(res.audioBase64.length > 0);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.DEEPGRAM_API_KEY;
    else process.env.DEEPGRAM_API_KEY = prevKey;
  }
});

test("deepgramTts.generateSpeech: handles Deepgram timeout/abort without throwing", async () => {
  const prevFetch = globalThis.fetch;
  const prevKey = process.env.DEEPGRAM_API_KEY;
  process.env.DEEPGRAM_API_KEY = "mock-dg-key";
  globalThis.fetch = async () => {
    const err = new Error("The operation was aborted due to timeout");
    err.name = "TimeoutError";
    throw err;
  };
  try {
    const res = await deepgramTts.generateSpeech("Hello world", "flux-alexis-en");
    // Either Edge-TTS fallback succeeds (object with audioBase64) or returns null cleanly without throwing
    assert.ok(res === null || typeof res.audioBase64 === "string");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.DEEPGRAM_API_KEY;
    else process.env.DEEPGRAM_API_KEY = prevKey;
  }
});
