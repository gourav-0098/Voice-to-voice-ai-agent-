/**
 * Step 5: /ws/voice Mode Normalization & Thinking Loop Guard Test Suite
 * backend/tests/step5_ws_voice_mode.test.mjs
 *
 * Verifies:
 *  1. /ws/voice uses modeContract.js normalization (FAST -> PERSONA, SEARCH/THINKING -> RESEARCH, booleans)
 *  2. /ws/voice emits canonical "PERSONA" (never "FAST") and "RESEARCH" mode events
 *  3. /ws/voice never calls runThinkingLoop on HIGH/MAX effort or isDeepQuery when in PERSONA mode
 */

import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";

import { CANONICAL_MODES } from "../services/modeContract.js";
import { setupVoiceWebSocket, resolveVoiceTurnMode } from "../services/voiceWebSocketService.js";
import streamingVoiceService from "../services/streamingVoiceService.js";
import adaptiveRagService from "../services/adaptiveRagService.js";
import factCheckService from "../services/factCheckService.js";
import toolService from "../services/toolService.js";

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

async function test(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failedTests++;
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STEP 5 /ws/voice MODE CONTRACT TEST SUITE");
console.log("================================================================================\n");

// -----------------------------------------------------------------------------
// 1. Unit tests for resolveVoiceTurnMode
// -----------------------------------------------------------------------------
console.log("🔹 1. resolveVoiceTurnMode Normalization & Guards");

await test("Normalizes legacy FAST, SEARCH, THINKING, and booleans to canonical modes", () => {
  assert.equal(resolveVoiceTurnMode({ data: { mode: "FAST" }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(resolveVoiceTurnMode({ data: { mode: "fast" }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(resolveVoiceTurnMode({ data: { mode: "PERSONA" }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(resolveVoiceTurnMode({ data: { mode: "SEARCH" }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(resolveVoiceTurnMode({ data: { mode: "THINKING" }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(resolveVoiceTurnMode({ data: { mode: "RESEARCH" }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(resolveVoiceTurnMode({ data: { thinkingMode: true }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(resolveVoiceTurnMode({ data: { thinkingMode: false }, prompt: "hi" }).canonicalMode, CANONICAL_MODES.PERSONA);
});

await test("Defaults to PERSONA when no mode is provided and route.mode is not DEEP", () => {
  const res = resolveVoiceTurnMode({ data: {}, route: { mode: "FAST" }, prompt: "hello" });
  assert.equal(res.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(res.shouldUseThinkingLoop, false);
});

await test("Uses RESEARCH when no explicit mode is provided and route.mode is DEEP", () => {
  const res = resolveVoiceTurnMode({ data: {}, route: { mode: "DEEP" }, prompt: "hello" });
  assert.equal(res.canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(res.shouldUseThinkingLoop, true);
});

await test("Never triggers shouldUseThinkingLoop on HIGH or MAX effort in PERSONA mode", () => {
  const highRes = resolveVoiceTurnMode({
    data: { mode: "PERSONA", effort: "HIGH" },
    route: { mode: "FAST" },
    prompt: "how are you doing today?",
  });
  assert.equal(highRes.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(highRes.isHighEffort, true);
  assert.equal(highRes.shouldUseThinkingLoop, false);

  const maxRes = resolveVoiceTurnMode({
    data: { mode: "FAST", effort: "MAX" },
    route: { mode: "FAST" },
    prompt: "tell me a joke",
  });
  assert.equal(maxRes.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(maxRes.isHighEffort, true);
  assert.equal(maxRes.shouldUseThinkingLoop, false);
});

await test("Never triggers shouldUseThinkingLoop on isDeepQuery in PERSONA mode (even with HIGH effort)", () => {
  const deepPrompt =
    "Design and architect a distributed microservices blueprint with roadmap and evaluate tradeoffs in detail for a high-throughput streaming pipeline.";
  const res = resolveVoiceTurnMode({
    data: { mode: "PERSONA", effort: "HIGH" },
    route: { mode: "DEEP" }, // even if router hints DEEP, explicit PERSONA wins
    prompt: deepPrompt,
  });
  assert.equal(res.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(res.isDeepQuery, true);
  assert.equal(res.isHighEffort, true);
  assert.equal(res.shouldUseThinkingLoop, false);
});

await test("Triggers shouldUseThinkingLoop in RESEARCH mode", () => {
  const res = resolveVoiceTurnMode({
    data: { mode: "RESEARCH", effort: "LOW" },
    route: { mode: "FAST" },
    prompt: "hello",
  });
  assert.equal(res.canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(res.shouldUseThinkingLoop, true);
});

// -----------------------------------------------------------------------------
// 2. Live /ws/voice WebSocket integration tests
// -----------------------------------------------------------------------------
console.log("\n🔹 2. Live /ws/voice WebSocket Mode Emission & Fast-Path Integration");

// Stub external-calling services to keep tests fast, deterministic, and offline
const origStreamVoice = streamingVoiceService.streamVoiceResponse;
const origGetGrounding = adaptiveRagService.getPersonaGrounding;
const origFactCheck = factCheckService.analyzeTurnFactCheck;
const origSearchWebDetailed = toolService.searchWebDetailed;
const origWebSearch = toolService.webSearch;

let streamCallCount = 0;

streamingVoiceService.streamVoiceResponse = async ({ onTokenDelta }) => {
  streamCallCount++;
  if (typeof onTokenDelta === "function") {
    onTokenDelta("Stubbed persona reply.");
  }
  return {
    fullText: "Stubbed persona reply.",
    firstAudioTimeMs: 5,
    firstTokenTimeMs: 2,
    totalLatencyMs: 8,
    sentenceCount: 1,
  };
};
adaptiveRagService.getPersonaGrounding = async () => ({ contextPrompt: "", ragSource: null });
factCheckService.analyzeTurnFactCheck = async () => ({ status: "skipped", flags: [] });
toolService.searchWebDetailed = async () => null;
toolService.webSearch = async () => "";

const server = http.createServer();
setupVoiceWebSocket(server);

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const wsUrl = `ws://127.0.0.1:${port}/ws/voice`;

async function sendSpeechAndCollect(payload, stopOnType = "turn_complete") {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const messages = [];
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error(`Timed out waiting for ${stopOnType}. Received: ${JSON.stringify(messages)}`));
    }, 5000);

    ws.on("open", () => {
      ws.send(JSON.stringify(payload));
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      messages.push(msg);
      if (msg.type === stopOnType || msg.type === "error" || msg.type === "quota_exceeded") {
        clearTimeout(timeout);
        ws.close();
        resolve(messages);
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

try {
  await test("/ws/voice normalizes legacy FAST to canonical PERSONA and emits mode: PERSONA", async () => {
    const beforeCount = streamCallCount;
    const msgs = await sendSpeechAndCollect({
      type: "speech",
      text: "Hey there, how is it going?",
      mode: "FAST",
      guestId: "step5_test_guest_1",
    });

    const modeMsg = msgs.find((m) => m.type === "mode");
    assert.ok(modeMsg, "Expected a mode message from /ws/voice");
    assert.equal(modeMsg.mode, "PERSONA");
    assert.notEqual(modeMsg.mode, "FAST");
    assert.equal(streamCallCount, beforeCount + 1, "Expected streamingVoiceService fast path to execute");
    assert.equal(msgs.some((m) => m.type === "thinking_step"), false, "Expected no thinking_step events");
  });

  await test("/ws/voice in PERSONA mode with HIGH effort and deep query does NOT call runThinkingLoop", async () => {
    const beforeCount = streamCallCount;
    const msgs = await sendSpeechAndCollect({
      type: "speech",
      text: "Design and architect a distributed microservices blueprint with roadmap and evaluate tradeoffs in detail across multiple regions and storage engines.",
      mode: "PERSONA",
      effort: "HIGH",
      guestId: "step5_test_guest_2",
    });

    const modeMsg = msgs.find((m) => m.type === "mode");
    assert.ok(modeMsg, "Expected a mode message from /ws/voice");
    assert.equal(modeMsg.mode, "PERSONA");
    assert.equal(msgs.some((m) => m.type === "thinking_step"), false, "runThinkingLoop must NOT emit thinking_step in PERSONA mode");
    assert.equal(streamCallCount, beforeCount + 1, "Expected streamingVoiceService fast path instead of runThinkingLoop");
  });

  await test("/ws/voice in PERSONA mode with MAX effort and deep query does NOT call runThinkingLoop", async () => {
    const beforeCount = streamCallCount;
    const msgs = await sendSpeechAndCollect({
      type: "speech",
      text: "Design and architect a fault-tolerant event-driven pipeline with detailed tradeoffs and blueprint.",
      mode: "PERSONA",
      effort: "MAX",
      guestId: "step5_test_guest_3",
    });

    const modeMsg = msgs.find((m) => m.type === "mode");
    assert.ok(modeMsg, "Expected a mode message from /ws/voice");
    assert.equal(modeMsg.mode, "PERSONA");
    assert.equal(msgs.some((m) => m.type === "thinking_step"), false);
    assert.equal(streamCallCount, beforeCount + 1);
  });

  await test("/ws/voice normalizes legacy SEARCH to canonical RESEARCH and emits mode: RESEARCH", async () => {
    const msgs = await sendSpeechAndCollect(
      {
        type: "speech",
        text: "What is quantum computing?",
        mode: "SEARCH",
        guestId: "step5_test_guest_4",
      },
      "mode"
    );

    const modeMsg = msgs.find((m) => m.type === "mode");
    assert.ok(modeMsg, "Expected a mode message from /ws/voice");
    assert.equal(modeMsg.mode, "RESEARCH");
  });
} finally {
  // Restore stubbed services and close HTTP server
  streamingVoiceService.streamVoiceResponse = origStreamVoice;
  adaptiveRagService.getPersonaGrounding = origGetGrounding;
  factCheckService.analyzeTurnFactCheck = origFactCheck;
  toolService.searchWebDetailed = origSearchWebDetailed;
  toolService.webSearch = origWebSearch;
  await new Promise((resolve) => server.close(resolve));
}

console.log("\n================================================================================");
console.log(`📊 TEST SUITE SUMMARY: ${passedTests}/${totalTests} PASSED (${failedTests} FAILED)`);
console.log("================================================================================");

if (failedTests > 0) {
  process.exit(1);
} else {
  console.log("🎉 All Step 5 /ws/voice mode contract tests passed successfully!\n");
  process.exit(0);
}
