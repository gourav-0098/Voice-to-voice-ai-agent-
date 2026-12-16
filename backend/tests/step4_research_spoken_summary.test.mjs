import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { extractSpokenSummary } from "../services/voiceWebSocketService.js";
import { AudioStreamQueue } from "../../frontend/app/voice/utils/audioStreamQueue.ts";

test("Step 2/4: extractSpokenSummary limits long RESEARCH reports to 2-3 sentences and strips headings/code/tables/citations", () => {
  const fullReport =
    "# Quarterly GDP Overview\n" +
    "| Metric | Value |\n|---|---|\n| GDP | 7.90% |\n\n" +
    "India's real GDP expanded by 7.90% year-over-year in the latest quarterly release [1]. " +
    "Manufacturing grew by 8.5% while services exports rose 9.2% [2]. " +
    "The RBI maintained its policy stance amid stable core inflation. " +
    "Fourth sentence with extra table details should not be read aloud.";

  const summary = extractSpokenSummary(fullReport, 3, 420);
  assert.ok(summary && summary.includes("7.90%"), "Must preserve decimal percentages intact");
  assert.ok(!summary.includes("Quarterly GDP Overview"), "Must strip markdown headings");
  assert.ok(!summary.includes("Fourth sentence"), "Must cap spoken summary at 3 sentences");
  assert.ok(!summary.includes("[1]"), "Must strip citation brackets for clean speech");
  assert.ok(summary.length <= 420);
});

test("Step 2: extractSpokenSummary returns null for missing, null, empty, or code-only input", () => {
  assert.equal(extractSpokenSummary(undefined), null);
  assert.equal(extractSpokenSummary(null), null);
  assert.equal(extractSpokenSummary(""), null);
  assert.equal(extractSpokenSummary("# Heading Only\n```js\nconst x = 1;\n```"), null);
});

test("Step 2: useVoiceWebSocket never falls back to speaking completeText when spokenSummary is missing", () => {
  const wsHookSrc = fs.readFileSync(path.resolve("frontend/app/voice/hooks/useVoiceWebSocket.ts"), "utf8");
  assert.equal(wsHookSrc.includes("msg.spokenSummary || completeText"), false, "Unsafe completeText fallback must be removed");
  assert.ok(wsHookSrc.includes('typeof msg.spokenSummary === "string" &&'), "Must require valid non-empty spokenSummary");
  assert.ok(wsHookSrc.includes("speakAiResponse(msg.spokenSummary.trim())"));
});

test("Step 2: /ws/voice streaming and Vercel SSE /api/voice/stream both emit spokenSummary", () => {
  const wsSvcSrc = fs.readFileSync(path.resolve("backend/services/voiceWebSocketService.js"), "utf8");
  const sseSrc = fs.readFileSync(path.resolve("backend/routes/voice.js"), "utf8");
  assert.ok(wsSvcSrc.includes("spokenSummary: extractSpokenSummary(streamResult.fullText"));
  assert.ok(sseSrc.includes("spokenSummary: extractSpokenSummary(result.fullText"));
});

test("[MOCKED] Step 2/4: ordered sentence-level summary playback stops cleanly on interruption and recovers on next turn", () => {
  const prevAudio = globalThis.Audio;
  const playedIndices = [];
  globalThis.Audio = class MockAudio {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      this.onended = null;
      this.onerror = null;
    }
    play() { return Promise.resolve(); }
    pause() {}
  };

  try {
    const queue = new AudioStreamQueue();
    queue.onChunkStart = (c) => playedIndices.push(c.index);

    queue.enqueue("UklGRg==", "audio/wav", "Sentence two.", 1);
    queue.enqueue("UklGRg==", "audio/wav", "Sentence one.", 0);
    queue.enqueue("UklGRg==", "audio/wav", "Sentence three.", 2);

    assert.deepEqual(playedIndices, [0]);
    queue.stop();
    assert.deepEqual(playedIndices, [0], "No stale chunks should play after queue.stop()");

    // Next turn recovery
    queue.reset(0);
    queue.enqueue("UklGRg==", "audio/wav", "Next turn sentence one.", 0);
    assert.deepEqual(playedIndices, [0, 0]);
  } finally {
    globalThis.Audio = prevAudio;
  }
});
