import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { AudioStreamQueue } from "../../frontend/app/voice/utils/audioStreamQueue.ts";

test("VisualizerCanvas disables RAF for reduced motion, idle, static states, and missing analyser", () => {
  const src = fs.readFileSync(
    path.resolve("frontend/app/voice/components/VisualizerCanvas.tsx"),
    "utf8"
  );
  assert.ok(src.includes("export function shouldAnimateState("));
  assert.ok(src.includes("if (reducedMotion) return false;"));
  assert.ok(src.includes('if (state === "connecting" || state === "reconnecting" || state === "processing")'));
  assert.ok(src.includes('if ((state === "listening" || state === "speaking") && hasAnalyser)'));
  assert.ok(src.includes("return false;"));
  assert.ok(src.includes('if (state === "transcribing" || state === "synthesizing") return "processing";'));
});

test("VisualizerCanvas redraws on state/theme/size/analyser changes and cleans up RAF and listener", () => {
  const src = fs.readFileSync(
    path.resolve("frontend/app/voice/components/VisualizerCanvas.tsx"),
    "utf8"
  );
  assert.ok(src.includes("}, [normalizedState, isDark, canvasWidth, canvasHeight, analyserNode]);"));
  assert.ok(src.includes('addEventListener("change", onMotionChange)'));
  assert.ok(src.includes('removeEventListener("change", onMotionChange)'));
  assert.ok(src.includes("cancelAnimationFrame(animFrameRef.current)"));
});

test("AudioStreamQueue attaches each HTMLAudioElement once via WeakMap and disposes cleanly", () => {
  let createCtxCalls = 0;
  let createSourceCalls = 0;
  let sourceDisconnected = 0;
  let analyserDisconnected = 0;
  let ctxClosed = 0;

  const origWindow = globalThis.window;
  globalThis.window = {
    AudioContext: class MockAudioContext {
      constructor() {
        createCtxCalls++;
        this.state = "running";
        this.destination = { id: "dest" };
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        ctxClosed++;
        return Promise.resolve();
      }
      createAnalyser() {
        return {
          fftSize: 0,
          smoothingTimeConstant: 0,
          connect() {},
          disconnect() {
            analyserDisconnected++;
          },
        };
      }
      createMediaElementSource() {
        createSourceCalls++;
        return {
          connect() {},
          disconnect() {
            sourceDisconnected++;
          },
        };
      }
    },
  };

  try {
    const queue = new AudioStreamQueue();
    const fakeAudio = { pause() {}, currentTime: 0, src: "", volume: 1 };

    const a1 = queue.attachAudioElement(fakeAudio);
    const a2 = queue.attachAudioElement(fakeAudio); // Same element: must NOT create duplicate source/ctx
    assert.ok(a1);
    assert.equal(a1, a2);
    assert.equal(createCtxCalls, 1);
    assert.equal(createSourceCalls, 1);
    assert.equal(queue.getAnalyser(), a1);

    queue.dispose();
    assert.equal(analyserDisconnected, 1);
    assert.equal(ctxClosed, 1);
    assert.equal(queue.getAnalyser(), null);
    assert.equal(sourceDisconnected, 0); // Element was not queue.currentAudio
  } finally {
    globalThis.window = origWindow;
  }
});

test("voice/page.tsx fixes hydration parity, RESEARCH speaker analyser isolation, timer cleanup, and footer", () => {
  const page = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");

  // Deterministic SSR initial state (no localStorage inside useState initializer)
  assert.ok(
    page.includes(
      'useState<"PERSONA" | "RESEARCH" | "FAST" | "SEARCH">("PERSONA")'
    )
  );
  assert.ok(
    page.includes('useState<"LOW" | "MEDIUM" | "HIGH" | "MAX">("MEDIUM")')
  );

  // RESEARCH speaker analyser must never fall back to micAnalyserRef
  assert.ok(
    page.includes(
      "setActiveAnalyser(audioQueueRef.current.getAnalyser() || speakerAnalyserRef.current || null)"
    )
  );
  assert.ok(!page.includes("speakerAnalyserRef.current || micAnalyserRef.current"));

  // Unmount cleanup disposes AudioStreamQueue and clears interruptedTimerRef
  assert.ok(page.includes("queue.dispose();"));
  assert.ok(page.includes("window.clearTimeout(interruptedTimerRef.current);"));

  // Research mode footer must not show persona label
  assert.ok(page.includes('isResearchMode ? "Research Mode" : activePersonaMeta.label'));
});
