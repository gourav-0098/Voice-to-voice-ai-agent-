import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { AudioStreamQueue } from "../../frontend/app/voice/utils/audioStreamQueue.ts";

test("Step 1: page.tsx merges AudioStreamQueue callbacks into a single useEffect and retains getUserMedia AEC flags", () => {
  const pageSrc = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  const startMatches = pageSrc.match(/onStartSpeaking\s*=\s*\(/g) || [];
  const stopMatches = pageSrc.match(/onStopSpeaking\s*=\s*\(/g) || [];
  assert.equal(startMatches.length, 1, "onStartSpeaking should be assigned in only one effect");
  assert.equal(stopMatches.length, 1, "onStopSpeaking should be assigned in only one effect");
  assert.ok(pageSrc.includes("stopListeningRef.current(false)"), "onStartSpeaking must call stopListeningRef.current(false)");
  assert.ok(pageSrc.includes("echoCancellation: true"));
  assert.ok(pageSrc.includes("noiseSuppression: true"));
  assert.ok(pageSrc.includes("autoGainControl: true"));
});

test("Step 1: real AudioStreamQueue fires onStartSpeaking (stopping mic + setting speaking state) and onStopSpeaking (resuming hands-free)", async () => {
  const prevAudio = globalThis.Audio;
  const createdAudios = [];
  globalThis.Audio = class MockAudio {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      this.preload = "auto";
      this.onended = null;
      this.onerror = null;
      createdAudios.push(this);
    }
    play() { return Promise.resolve(); }
    pause() {}
  };

  try {
    const queue = new AudioStreamQueue();
    let isAiSpeaking = false;
    let pipelineState = "idle";
    const stopListeningCalls = [];
    let resumeScheduled = false;
    const handsFree = true;
    const isStarted = true;

    queue.onStartSpeaking = () => {
      isAiSpeaking = true;
      pipelineState = "speaking";
      stopListeningCalls.push(false);
    };
    queue.onStopSpeaking = () => {
      isAiSpeaking = false;
      if (handsFree && isStarted) {
        resumeScheduled = true;
      }
    };

    queue.enqueue("UklGRg==", "audio/wav", "Hello", 0);
    assert.equal(isAiSpeaking, true);
    assert.equal(pipelineState, "speaking");
    assert.deepEqual(stopListeningCalls, [false]);
    assert.equal(createdAudios.length, 1);

    // Simulate audio finishing
    createdAudios[0].onended();
    assert.equal(isAiSpeaking, false);
    assert.equal(resumeScheduled, true);

    // Simulate unmount cleanup
    queue.onStartSpeaking = undefined;
    queue.onStopSpeaking = undefined;
    queue.stop();
    assert.equal(queue.onStartSpeaking, undefined);
    assert.equal(queue.onStopSpeaking, undefined);
  } finally {
    globalThis.Audio = prevAudio;
  }
});
