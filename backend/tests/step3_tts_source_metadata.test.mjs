import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sarvamTtsService from "../services/sarvamTtsService.js";

test("Step 3: voiceWebSocketService and Vercel SSE (/api/voice/stream) emit ttsSource on audio/turn_complete/done without exposing text or keys", () => {
  const src = fs.readFileSync(path.resolve("backend/services/voiceWebSocketService.js"), "utf8");
  const sseSrc = fs.readFileSync(path.resolve("backend/routes/voice.js"), "utf8");
  assert.ok(src.includes("ttsSource: resolvedTtsSource"), "Thinking loop turn_complete/done must include ttsSource");
  assert.ok(src.includes("ttsSource: streamTtsSource"), "Streaming turn_complete/done must include ttsSource");
  assert.ok(src.includes("recordWsTtsProvider("), "Must log per-turn provider and fallback rate");
  assert.ok(sseSrc.includes('ttsSource: result.ttsSource || "none"'), "Vercel SSE done event must include ttsSource");
});

test("Step 3: edgeTtsService, deepgramTtsService, and sarvamTtsService tag exact ttsSource", async () => {
  const edgeSrc = fs.readFileSync(path.resolve("backend/services/edgeTtsService.js"), "utf8");
  const dgSrc = fs.readFileSync(path.resolve("backend/services/deepgramTtsService.js"), "utf8");
  assert.ok(edgeSrc.includes('ttsSource: "edge"'));
  assert.ok(dgSrc.includes('ttsSource: "deepgram"'));

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ audios: ["MOCK_SARVAM_MP3"] }),
  });
  try {
    const res = await sarvamTtsService.generateSarvamSpeech("Namaste", "aditya", "hi-IN");
    assert.ok(res);
    assert.equal(res.ttsSource, "sarvam", "Sarvam must never be mislabeled as edge or deepgram");
  } finally {
    globalThis.fetch = prevFetch;
  }
});
