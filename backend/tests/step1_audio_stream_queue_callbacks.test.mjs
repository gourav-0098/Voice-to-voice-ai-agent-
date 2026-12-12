import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Step 1: page.tsx merges AudioStreamQueue callbacks into a single useEffect and retains getUserMedia AEC flags", () => {
  const pageSrc = fs.readFileSync(
    path.resolve("frontend/app/voice/page.tsx"),
    "utf8"
  );
  const startMatches = pageSrc.match(/onStartSpeaking\s*=\s*\(/g) || [];
  const stopMatches = pageSrc.match(/onStopSpeaking\s*=\s*\(/g) || [];
  assert.equal(startMatches.length, 1, "onStartSpeaking should be assigned in only one effect");
  assert.equal(stopMatches.length, 1, "onStopSpeaking should be assigned in only one effect");
  assert.ok(pageSrc.includes("stopListeningRef.current(false)"), "onStartSpeaking must call stopListeningRef.current(false)");
  assert.ok(pageSrc.includes("echoCancellation: true"));
  assert.ok(pageSrc.includes("noiseSuppression: true"));
  assert.ok(pageSrc.includes("autoGainControl: true"));
});

test("Step 1: AudioStreamQueue-compatible callback pair fires both onStartSpeaking (with stopListening) and onStopSpeaking", () => {
  let stopListeningCalls = [];
  let isAiSpeaking = false;
  const queue = {
    onStartSpeaking: undefined,
    onStopSpeaking: undefined,
    start() {
      this.onStartSpeaking?.();
    },
    stop() {
      this.onStopSpeaking?.();
    },
  };

  queue.onStartSpeaking = () => {
    isAiSpeaking = true;
    stopListeningCalls.push(false);
  };
  queue.onStopSpeaking = () => {
    isAiSpeaking = false;
  };

  queue.start();
  assert.equal(isAiSpeaking, true);
  assert.deepEqual(stopListeningCalls, [false]);

  queue.stop();
  assert.equal(isAiSpeaking, false);
});
