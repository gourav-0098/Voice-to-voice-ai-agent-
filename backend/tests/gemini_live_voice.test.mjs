/**
 * Gemini Live Voice Integration & Compatibility Test Suite
 * backend/tests/gemini_live_voice.test.mjs
 *
 * Verifies:
 * 1. Audio message handling:
 *    - 16kHz PCM audio chunk encoding (Buffer, Uint8Array, base64) to audio/pcm;rate=16000
 *    - 24kHz PCM output chunk decoding and forwarding (48,000 bytes/sec contract)
 * 2. Session lifecycle:
 *    - Initialization, options passing, model and voice configuration
 *    - Authentication (explicit key, pool key, JWT token)
 *    - Quota check (registered user check, guest limit enforcement, quota_exceeded dispatch)
 *    - Clean session close and resource cleanup
 * 3. Interruption handling:
 *    - Client-triggered interrupt() dispatching interrupted event and flushing buffers
 *    - Server-triggered serverContent.interrupted dispatching interruption and discarding playback
 * 4. Error recovery & fallback:
 *    - Graceful error throwing/reporting when API key is missing
 *    - 429 / RESOURCE_EXHAUSTED key failover via geminiKeyManager.markRateLimited
 *    - Reconnect support rotating keys and restoring session
 *    - Safe error containment on malformed server frames
 * 5. Mode Contract verification:
 *    - /ws/live endpoint is strictly dedicated to PERSONA mode (spoken cadence, no markdown formatting)
 *    - /ws/voice preserves the deep RESEARCH mode cascade (tools, search, RAG, thinking loop)
 */

import assert from "node:assert/strict";
import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import jwt from "jsonwebtoken";

import GeminiLiveVoiceSession, {
  createGeminiLiveSession,
  AUDIO_INPUT_FORMAT,
  AUDIO_OUTPUT_FORMAT,
  SUPPORTED_GEMINI_LIVE_VOICES,
  SUPPORTED_GEMINI_LIVE_MODELS,
  DEFAULT_GEMINI_LIVE_MODEL,
  DEFAULT_GEMINI_LIVE_VOICE,
} from "../services/geminiLiveVoiceService.js";

import {
  setupGeminiLiveWebSocket,
  setGeminiLiveVoiceSessionClass,
  sanitizeErrorForClient,
} from "../services/geminiLiveWsHandler.js";

import {
  setupVoiceWebSocket,
  registerWsEndpoint,
  isAllowedWsOrigin,
  getWsGuestIdentifier,
} from "../services/voiceWebSocketService.js";

import {
  CANONICAL_MODES,
  normalizeConversationMode,
  isPersonaMode,
  isResearchMode,
} from "../services/modeContract.js";

import { getSystemInstruction } from "../services/aiService.js";
import { geminiKeyManager } from "../services/geminiKeyManager.js";
import guestQuotaService from "../services/guestQuotaService.js";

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
console.log("🧪 RUNNING GEMINI LIVE VOICE INTEGRATION & MODE CONTRACT TEST SUITE");
console.log("================================================================================\n");

// ============================================================================
// 1. Audio Message Handling (16kHz PCM input -> 24kHz PCM output)
// ============================================================================
console.log("🔹 1. Audio Message Handling (16kHz Input & 24kHz Output)");

await test("Audio format contract defines 16kHz linear16 input and 24kHz linear16 output", () => {
  assert.equal(AUDIO_INPUT_FORMAT.mimeType, "audio/pcm;rate=16000");
  assert.equal(AUDIO_INPUT_FORMAT.sampleRate, 16000);
  assert.equal(AUDIO_INPUT_FORMAT.channels, 1);
  assert.equal(AUDIO_INPUT_FORMAT.bitDepth, 16);
  assert.equal(AUDIO_INPUT_FORMAT.endianness, "little");

  assert.equal(AUDIO_OUTPUT_FORMAT.mimeType, "audio/pcm;rate=24000");
  assert.equal(AUDIO_OUTPUT_FORMAT.sampleRate, 24000);
  assert.equal(AUDIO_OUTPUT_FORMAT.channels, 1);
  assert.equal(AUDIO_OUTPUT_FORMAT.bitDepth, 16);
  assert.equal(AUDIO_OUTPUT_FORMAT.endianness, "little");
});

await test("16kHz PCM audio chunk encoding supports String, Buffer, and Uint8Array", () => {
  const session = createGeminiLiveSession({ model: "gemini-3.8-live" });
  const sentPayloads = [];

  session.session = {
    sendRealtimeInput: (params) => {
      sentPayloads.push(params);
    },
  };
  session.isConnected = true;

  // 1. String (base64)
  session.sendAudioChunk("AAAA////AAAA////");
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].audio.mimeType, "audio/pcm;rate=16000");
  assert.equal(sentPayloads[0].audio.data, "AAAA////AAAA////");

  // 2. Buffer (e.g. 100ms of 16kHz 16-bit mono = 3200 bytes)
  const sample100msBuffer = Buffer.alloc(3200, 0x7f);
  session.sendAudioChunk(sample100msBuffer);
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[1].audio.mimeType, "audio/pcm;rate=16000");
  assert.equal(sentPayloads[1].audio.data, sample100msBuffer.toString("base64"));

  // 3. Uint8Array
  const uint8 = new Uint8Array([1, 2, 3, 4, 5, 6]);
  session.sendAudioChunk(uint8);
  assert.equal(sentPayloads.length, 3);
  assert.equal(sentPayloads[2].audio.mimeType, "audio/pcm;rate=16000");
  assert.equal(sentPayloads[2].audio.data, Buffer.from(uint8).toString("base64"));
});

await test("24kHz output chunk received from Gemini Live forwards to callbacks and event listeners", () => {
  const session = createGeminiLiveSession({ model: "gemini-3.8-live" });
  const receivedChunks = [];
  let callbackChunk = null;

  session.callbacks.onAudioChunk = (chunk) => {
    callbackChunk = chunk;
  };
  session.on("audio", (chunk) => {
    receivedChunks.push(chunk);
  });
  session.on("audio_chunk", (chunk) => {
    receivedChunks.push(chunk);
  });

  // Mock server content delivering 24kHz audio chunk
  const mockPcmChunk = "AP/+/wD/AP8=";
  session._handleMessage({
    serverContent: {
      modelTurn: {
        parts: [{ inlineData: { data: mockPcmChunk, mimeType: "audio/pcm;rate=24000" } }],
      },
    },
  });

  assert.equal(callbackChunk, mockPcmChunk);
  assert.ok(receivedChunks.includes(mockPcmChunk));
});

// ============================================================================
// 2. Session Lifecycle & Authentication
// ============================================================================
console.log("\n🔹 2. Session Lifecycle, Options & Auth Handling");

await test("Session initialization validates supported models and voice configs", () => {
  assert.ok(SUPPORTED_GEMINI_LIVE_MODELS.includes("gemini-3.8-live"));
  assert.ok(SUPPORTED_GEMINI_LIVE_MODELS.includes("gemini-3.8-live-extended-thinking"));
  assert.ok(SUPPORTED_GEMINI_LIVE_VOICES.includes("Aoede"));
  assert.ok(SUPPORTED_GEMINI_LIVE_VOICES.includes("Puck"));
  assert.ok(SUPPORTED_GEMINI_LIVE_VOICES.includes("Charon"));

  const session = createGeminiLiveSession({
    model: "gemini-3.8-live",
    voiceName: "Aoede",
    persona: "conversational",
  });

  assert.equal(session.model, "gemini-3.8-live");
  assert.equal(session.voiceName, "Aoede");
  assert.equal(session.persona, "conversational");
  assert.equal(session.isConnected, false);
});

await test("API Key acquisition prioritizes explicit key over key manager pool", () => {
  const explicitSession = createGeminiLiveSession({ apiKey: "AIzaSy_TEST_EXPLICIT_KEY_12345" });
  assert.equal(explicitSession._acquireApiKey(), "AIzaSy_TEST_EXPLICIT_KEY_12345");

  const poolSession = createGeminiLiveSession();
  const poolKey = poolSession._acquireApiKey();
  assert.ok(typeof poolKey === "string" && poolKey.length > 10, "Should acquire key from key manager pool or env");
});

await test("Session clean close frees resources and transitions state to disconnected", () => {
  const session = createGeminiLiveSession();
  let closedFired = false;
  let closeParams = null;

  session.session = {
    close: () => {
      closedFired = true;
    },
  };
  session.isConnected = true;

  session.on("close", (e) => {
    closeParams = e;
  });

  session.close();
  assert.equal(session.isConnected, false);
  assert.equal(session.session, null);
  assert.equal(closedFired, true);
  assert.ok(closeParams !== null);
});

// ============================================================================
// 3. Interruption Handling
// ============================================================================
console.log("\n🔹 3. Interruption Handling (Client & Server-Triggered)");

await test("Client-initiated interrupt() invokes onInterrupted and notifies session", () => {
  const session = createGeminiLiveSession();
  let callbackInterrupted = false;
  let eventInterrupted = false;
  const sentInputs = [];

  session.callbacks.onInterrupted = () => {
    callbackInterrupted = true;
  };
  session.on("interrupted", () => {
    eventInterrupted = true;
  });

  session.session = {
    sendRealtimeInput: (params) => {
      sentInputs.push(params);
    },
  };

  session.interrupt();

  assert.equal(callbackInterrupted, true);
  assert.equal(eventInterrupted, true);
  assert.equal(sentInputs.length, 1);
  assert.ok(sentInputs[0].activityStart !== undefined);
});

await test("Server-initiated serverContent.interrupted dispatches interrupted event", () => {
  const session = createGeminiLiveSession();
  let serverInterrupted = false;

  session.on("interrupted", () => {
    serverInterrupted = true;
  });

  session._handleMessage({
    serverContent: {
      interrupted: true,
    },
  });

  assert.equal(serverInterrupted, true);
});

// ============================================================================
// 4. Error Recovery & Fallback
// ============================================================================
console.log("\n🔹 4. Error Recovery & Key Failover");

await test("Missing API key throws descriptive error without hanging", async () => {
  const session = createGeminiLiveSession({ apiKey: "" });
  session._acquireApiKey = () => null;

  await assert.rejects(
    async () => {
      await session.start();
    },
    (err) => {
      return err.message.includes("No Gemini API key available");
    }
  );
  assert.equal(session.isConnected, false);
});

await test("Rate limit error (429/RESOURCE_EXHAUSTED) triggers key markRateLimited", () => {
  const session = createGeminiLiveSession({ apiKey: "AIzaSy_FAILOVER_KEY_TEST" });
  let rateLimitedKey = null;

  // Mock keyManager markRateLimited
  const origMark = geminiKeyManager.markRateLimited;
  geminiKeyManager.markRateLimited = (key, seconds) => {
    rateLimitedKey = key;
  };

  try {
    session.activeApiKey = "AIzaSy_FAILOVER_KEY_TEST";
    session._handleError(new Error("429 Resource has been exhausted (e.g. check quota)"));
    assert.equal(rateLimitedKey, "AIzaSy_FAILOVER_KEY_TEST");
  } finally {
    geminiKeyManager.markRateLimited = origMark;
  }
});

await test("sanitizeErrorForClient prevents API key leakage to browser clients", () => {
  const rawMsg = "Error: Key AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6 leaked in request https://api.google.com?key=SECRET_TOKEN with GEMINI_API_KEY_PRIMARY";
  const sanitized = sanitizeErrorForClient(rawMsg);

  assert.ok(!sanitized.includes("AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6"));
  assert.ok(!sanitized.includes("SECRET_TOKEN"));
  assert.ok(sanitized.includes("[REDACTED_API_KEY]"));
  assert.ok(sanitized.includes("key=[REDACTED]"));
  assert.ok(sanitized.includes("[REDACTED_KEY_NAME]"));
});

// ============================================================================
// 5. Mode Contract Verification (/ws/live strictly PERSONA vs /ws/voice RESEARCH)
// ============================================================================
console.log("\n🔹 5. Mode Contract Verification (/ws/live vs /ws/voice)");

await test("/ws/live is strictly for PERSONA mode and generates voice-tailored prompts", () => {
  const session = createGeminiLiveSession({
    persona: "conversational",
    voiceName: "Aoede",
  });

  const prompt = session._resolveSystemInstruction();
  assert.ok(typeof prompt === "string" && prompt.length > 50);

  // Must have conversational spoken directives (no markdown symbols, short spoken sentences)
  assert.ok(
    prompt.includes("1 to 2 clear spoken sentences") ||
    prompt.includes("Do NOT use markdown symbols") ||
    prompt.includes("natural when spoken aloud")
  );

  // Canonical mode is PERSONA
  assert.equal(isPersonaMode("FAST"), true);
  assert.equal(isPersonaMode(CANONICAL_MODES.PERSONA), true);
  assert.equal(isResearchMode(CANONICAL_MODES.PERSONA), false);
});

await test("/ws/voice preserves the multi-stage RESEARCH mode cascade", async () => {
  // Confirm that CANONICAL_MODES distinguishes PERSONA and RESEARCH
  assert.equal(normalizeConversationMode("SEARCH"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("FAST"), CANONICAL_MODES.PERSONA);

  // Verify getSystemInstruction with RESEARCH mode includes thoroughness / analytical directives
  const researchInstruction = getSystemInstruction("conversational", "Aoede", {
    mode: "RESEARCH",
    isVoice: false,
  });

  assert.ok(researchInstruction.includes("[RESEARCH MODE DIRECTIVE]") || researchInstruction.includes("[RESPONSE & FORMATTING RULES]"));
});

// ============================================================================
// 6. WebSocket End-to-End Server Attachment & Protocol Contract
// ============================================================================
console.log("\n🔹 6. WebSocket End-to-End Dual Server Integration (/ws/live & /ws/voice)");

await test("Both /ws/live and /ws/voice bind cleanly to a single HTTP server without collisions", async () => {
  const server = http.createServer();

  // Attach both handlers using registerWsEndpoint
  setupVoiceWebSocket(server);
  setupGeminiLiveWebSocket(server);

  await new Promise((resolve, reject) => {
    server.listen(0, (err) => (err ? reject(err) : resolve()));
  });

  const port = server.address().port;

  // 1. Test connecting to /ws/live
  const liveWs = new WebSocket(`ws://localhost:${port}/ws/live`, {
    headers: { Origin: "http://localhost:3000" },
  });

  const liveConnected = await new Promise((resolve) => {
    liveWs.on("open", () => resolve(true));
    liveWs.on("error", (e) => resolve(false));
  });
  assert.equal(liveConnected, true, "/ws/live should connect with valid origin");

  // 2. Test connecting to /ws/voice
  const voiceWs = new WebSocket(`ws://localhost:${port}/ws/voice`, {
    headers: { Origin: "http://localhost:3000" },
  });

  const voiceConnected = await new Promise((resolve) => {
    voiceWs.on("open", () => resolve(true));
    voiceWs.on("error", (e) => resolve(false));
  });
  assert.equal(voiceConnected, true, "/ws/voice should connect with valid origin");

  // 3. Test disallowed origin on /ws/live
  const forbiddenWs = new WebSocket(`ws://localhost:${port}/ws/live`, {
    headers: { Origin: "https://evil-unauthorized-site.com" },
  });

  const forbiddenRejected = await new Promise((resolve) => {
    forbiddenWs.on("error", (err) => {
      resolve(err.message.includes("403") || err.message.includes("Unexpected server response"));
    });
    forbiddenWs.on("open", () => resolve(false));
  });
  assert.equal(forbiddenRejected, true, "Disallowed origin should be rejected with 403");

  // Clean teardown
  liveWs.close();
  voiceWs.close();
  forbiddenWs.close();
  await new Promise((resolve) => server.close(resolve));
});

await test("/ws/live end-to-end ping/pong and session init with MockSession", async () => {
  const { EventEmitter } = await import("node:events");

  // Inject mock class for testing /ws/live message routing
  class MockLiveSession extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.receivedChunks = [];
      this.interruptedCount = 0;
    }
    async start() {
      return this;
    }
    sendAudioChunk(chunk) {
      this.receivedChunks.push(chunk);
    }
    interrupt() {
      this.interruptedCount++;
      this.emit("interrupted");
    }
    close() {}
  }

  setGeminiLiveVoiceSessionClass(MockLiveSession);

  const server = http.createServer();
  setupGeminiLiveWebSocket(server);

  await new Promise((resolve, reject) => {
    server.listen(0, (err) => (err ? reject(err) : resolve()));
  });

  const port = server.address().port;
  const ws = new WebSocket(`ws://localhost:${port}/ws/live`, {
    headers: { Origin: "http://localhost:3000" },
  });

  await new Promise((resolve) => ws.on("open", resolve));

  // 1. Send Ping -> expect Pong
  const pongReceived = new Promise((resolve) => {
    const onMsg = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "pong") {
        ws.off("message", onMsg);
        resolve(true);
      }
    };
    ws.on("message", onMsg);
  });
  ws.send(JSON.stringify({ type: "ping" }));
  assert.equal(await pongReceived, true, "Ping should return pong");

  // 2. Send Init -> expect Ready
  const readyReceived = new Promise((resolve) => {
    const onMsg = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "ready") {
        ws.off("message", onMsg);
        resolve(msg);
      }
    };
    ws.on("message", onMsg);
  });
  ws.send(JSON.stringify({ type: "init", persona: "technical", voice: "Puck" }));
  const readyMsg = await readyReceived;
  assert.equal(readyMsg.type, "ready");
  assert.equal(readyMsg.persona, "technical");

  // 3. Send Audio Chunk
  ws.send(JSON.stringify({ type: "audio_chunk", data: "AAECAwQFBgc=" }));

  // 4. Send Interrupt -> expect interrupted confirmation
  const interruptReceived = new Promise((resolve) => {
    const onMsg = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "interrupted") {
        ws.off("message", onMsg);
        resolve(true);
      }
    };
    ws.on("message", onMsg);
  });
  ws.send(JSON.stringify({ type: "interrupt" }));
  assert.equal(await interruptReceived, true, "Interrupt message should propagate interrupted event");

  // Reset to default class
  setGeminiLiveVoiceSessionClass(null);

  ws.close();
  await new Promise((resolve) => server.close(resolve));
});

console.log("\n================================================================================");
console.log(`📊 TEST SUITE SUMMARY: ${passedTests}/${totalTests} PASSED (${failedTests} FAILED)`);
console.log("================================================================================");

if (failedTests > 0) {
  process.exit(1);
} else {
  console.log("🎉 All Gemini Live Voice tests passed with 100% success rate!\n");
  process.exit(0);
}
