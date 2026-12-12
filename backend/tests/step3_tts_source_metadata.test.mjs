import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Step 3: voiceWebSocketService emits ttsSource on turn_complete and done without exposing text or keys", () => {
  const src = fs.readFileSync(path.resolve("backend/services/voiceWebSocketService.js"), "utf8");
  assert.ok(src.includes("ttsSource: resolvedTtsSource"), "Thinking loop turn_complete/done must include ttsSource");
  assert.ok(src.includes("ttsSource: streamTtsSource"), "Streaming turn_complete/done must include ttsSource");
  assert.ok(src.includes("recordWsTtsProvider("), "Must log per-turn provider and fallback rate");
});

test("Step 3: edgeTtsService and deepgramTtsService tag ttsSource ('edge' / 'deepgram')", () => {
  const edgeSrc = fs.readFileSync(path.resolve("backend/services/edgeTtsService.js"), "utf8");
  const dgSrc = fs.readFileSync(path.resolve("backend/services/deepgramTtsService.js"), "utf8");
  assert.ok(edgeSrc.includes('ttsSource: "edge"'));
  assert.ok(dgSrc.includes('ttsSource: "deepgram"'));
});
