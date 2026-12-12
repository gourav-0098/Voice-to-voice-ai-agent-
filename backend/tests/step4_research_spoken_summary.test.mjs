import test from "node:test";
import assert from "node:assert/strict";
import { extractSpokenSummary } from "../services/voiceWebSocketService.js";
import { AudioStreamQueue } from "../../frontend/app/voice/utils/audioStreamQueue.ts";

test("Step 4: extractSpokenSummary limits long RESEARCH reports to 2-3 sentences without splitting decimals", () => {
  const fullReport =
    "India's real GDP expanded by 7.90% year-over-year in the latest quarterly release [1]. " +
    "Manufacturing grew by 8.5% while services exports rose 9.2% [2]. " +
    "The RBI maintained its policy stance amid stable core inflation. " +
    "Fourth sentence with extra table details should not be read aloud. " +
    "Fifth sentence with even more verbose methodology notes.";

  const summary = extractSpokenSummary(fullReport, 3, 420);
  assert.ok(summary.includes("7.90%"), "Must preserve decimal percentages intact");
  assert.ok(!summary.includes("Fourth sentence"), "Must cap spoken summary at 3 sentences");
  assert.ok(!summary.includes("[1]"), "Must strip citation brackets for clean speech");
  assert.ok(summary.length <= 420);
});

test("[MOCKED] Step 4: ordered sentence-level summary playback stops cleanly on interruption without stale chunks", () => {
  const prevAudio = globalThis.Audio;
  const playedIndices = [];
  const createdAudios = [];
  globalThis.Audio = class MockAudio {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      this.onended = null;
      this.onerror = null;
      createdAudios.push(this);
    }
    play() { return Promise.resolve(); }
    pause() {}
  };

  try {
    const queue = new AudioStreamQueue();
    queue.onChunkStart = (c) => playedIndices.push(c.index);

    // Enqueue 3 summary sentences out of order (1 before 0, then 2) -> must play 0 first
    queue.enqueue("UklGRg==", "audio/wav", "Sentence two.", 1);
    queue.enqueue("UklGRg==", "audio/wav", "Sentence one.", 0);
    queue.enqueue("UklGRg==", "audio/wav", "Sentence three.", 2);

    // Interrupt immediately after sentence 0 starts
    assert.deepEqual(playedIndices, [0]);
    queue.stop();
    assert.deepEqual(playedIndices, [0], "No stale chunks should play after queue.stop()");
  } finally {
    globalThis.Audio = prevAudio;
  }
});
