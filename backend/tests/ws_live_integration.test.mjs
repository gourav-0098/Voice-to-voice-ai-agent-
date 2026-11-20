import assert from "assert";
import http from "http";
import { WebSocket } from "ws";
import EventEmitter from "events";
import { setupVoiceWebSocket } from "../services/voiceWebSocketService.js";
import {
  setupGeminiLiveWebSocket,
  setGeminiLiveVoiceSessionClass,
  sanitizeErrorForClient,
} from "../services/geminiLiveWsHandler.js";

console.log("🧪 Starting WebSocket integration tests (/ws/voice & /ws/live)...");

// Mock GeminiLiveVoiceSession for testing
class MockGeminiLiveVoiceSession extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.audioChunks = [];
    this.streamEnded = false;
    this.textMessages = [];
    this.interrupted = false;
    this.closed = false;
  }

  async start() {
    return true;
  }

  sendAudioChunk(chunk) {
    this.audioChunks.push(chunk);
  }

  sendAudioStreamEnd() {
    this.streamEnded = true;
  }

  sendTextMessage(text) {
    this.textMessages.push(text);
  }

  interrupt() {
    this.interrupted = true;
  }

  close() {
    this.closed = true;
    this.emit("close");
  }
}

// Inject mock session class
setGeminiLiveVoiceSessionClass(MockGeminiLiveVoiceSession);

async function runTests() {
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end("OK");
  });

  // Attach both WebSockets to the same HTTP server
  setupVoiceWebSocket(server);
  setupGeminiLiveWebSocket(server);

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  console.log(`📡 Test HTTP Server listening on port ${port}`);

  let activeMockSession = null;
  // Monkey patch setGeminiLiveVoiceSessionClass to capture active instance
  class CapturingMockSession extends MockGeminiLiveVoiceSession {
    constructor(opts) {
      super(opts);
      activeMockSession = this;
    }
  }
  setGeminiLiveVoiceSessionClass(CapturingMockSession);

  // 1. Test Origin Validation Rejection
  console.log("➡️ Test 1: Reject unauthorized origin on /ws/live");
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws/live`, {
      headers: { Origin: "http://malicious-attacker.com" },
    });
    ws.on("open", () => reject(new Error("Should not connect with disallowed origin!")));
    ws.on("error", (err) => {
      assert(err.message.includes("403") || err.message.includes("Unexpected server response"), "Expected 403 status");
      resolve();
    });
  });
  console.log("✅ Test 1 passed: Disallowed origin rejected with 403");

  // 2. Test Origin Validation Acceptance on /ws/voice
  console.log("➡️ Test 2: Connect to /ws/voice with allowed origin");
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws/voice`, {
      headers: { Origin: "http://localhost:3000" },
    });
    ws.on("open", () => {
      ws.close();
      resolve();
    });
    ws.on("error", reject);
  });
  console.log("✅ Test 2 passed: /ws/voice connects cleanly");

  // 3. Test Connect to /ws/live and Lifecycle
  console.log("➡️ Test 3: Connect to /ws/live, initialize, and bidirectional events");
  activeMockSession = null;
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws/live`, {
      headers: { Origin: "http://localhost:3000" },
    });

    const receivedMessages = [];

    ws.on("error", reject);

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      receivedMessages.push(msg);

      if (msg.type === "ready") {
        console.log("   Received 'ready' event from server. Testing audio chunk forwarding...");
        // Send base64 audio chunk
        ws.send(JSON.stringify({ type: "audio_chunk", data: "QUJDREVGRw==" }));

        // Send binary audio chunk
        const binaryBuffer = Buffer.from([1, 2, 3, 4, 5]);
        ws.send(binaryBuffer);

        // Send audio stream end
        ws.send(JSON.stringify({ type: "audio_stream_end" }));

        // Send text message
        ws.send(JSON.stringify({ type: "text", text: "Hello Gemini Live!" }));

        // Send interrupt
        ws.send(JSON.stringify({ type: "interrupt" }));

        // Now simulate Gemini sending events back to client
        setTimeout(() => {
          assert(activeMockSession, "activeMockSession must be initialized");
          assert.strictEqual(activeMockSession.audioChunks.length, 2, "Expected 2 audio chunks received");
          assert.strictEqual(activeMockSession.audioChunks[0], "QUJDREVGRw==");
          assert.strictEqual(activeMockSession.audioChunks[1], binaryBuffer.toString("base64"));
          assert.strictEqual(activeMockSession.streamEnded, true, "streamEnded should be true");
          assert.strictEqual(activeMockSession.textMessages[0], "Hello Gemini Live!");
          assert.strictEqual(activeMockSession.interrupted, true, "interrupted should be true");

          // Emit server-side events to test forwarding to client
          activeMockSession.emit("audio_chunk", "QUxMSUdORUQ=", 24000);
          activeMockSession.emit("output_transcript", "AI spoken reply", false);
          activeMockSession.emit("input_transcript", "User spoken text", true);
          activeMockSession.emit("interrupted");
          activeMockSession.emit("turn_complete", { reason: "turn_finished" });
          activeMockSession.emit("error", new Error("Simulated key=AIzaSyA1234567890123456789012345678 error"));
        }, 100);
      }

      // Check if error message arrived and was properly sanitized
      if (msg.type === "error" && msg.message.includes("[REDACTED")) {
        console.log("   Verifying received event stream and sanitization...");
        const types = receivedMessages.map((m) => m.type);
        assert(types.includes("ready"), "Should include ready");
        assert(types.includes("audio_chunk"), "Should include audio_chunk");
        assert(types.includes("output_transcript"), "Should include output_transcript");
        assert(types.includes("input_transcript"), "Should include input_transcript");
        assert(types.includes("interrupted"), "Should include interrupted");
        assert(types.includes("turn_complete"), "Should include turn_complete");
        assert(types.includes("error"), "Should include error");

        // Verify API KEY was redacted
        assert(!msg.message.includes("AIzaSyA"), "API key must NOT be leaked!");

        // Close socket and verify session cleanup
        ws.close();
      }
    });

    ws.on("open", () => {
      // Send init message
      ws.send(JSON.stringify({
        type: "init",
        persona: "friendly_expert",
        language: "en",
        voice: "Puck",
      }));
    });

    ws.on("close", () => {
      setTimeout(() => {
        assert.strictEqual(activeMockSession.closed, true, "Session must be closed on socket disconnect");
        resolve();
      }, 50);
    });
  });
  console.log("✅ Test 3 passed: Session lifecycle, audio/text forwarding, and event dispatch work 100%");

  // 4. Test API Key Sanitizer directly
  console.log("➡️ Test 4: Verify API key sanitization unit tests");
  const dirty1 = "GoogleGenAI Error: API key AIzaSyD987654321012345678901234567890 is invalid";
  const clean1 = sanitizeErrorForClient(dirty1);
  assert(!clean1.includes("AIzaSy"), "Must redact AIza keys");
  assert(clean1.includes("[REDACTED_API_KEY]"), "Must insert redaction tag");

  const dirty2 = "Failed request url https://generativelanguage.googleapis.com?key=someSecretKey123&v=1";
  const clean2 = sanitizeErrorForClient(dirty2);
  assert(!clean2.includes("someSecretKey123"), "Must redact query parameter keys");
  console.log("✅ Test 4 passed: API key sanitization verified");

  // 5. Test Max Payload limit on /ws/live (128 KB)
  console.log("➡️ Test 5: Verify max payload limit on /ws/live (128 KB)");
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws/live`, {
      headers: { Origin: "http://localhost:3000" },
    });

    ws.on("open", () => {
      // Send a payload exceeding 128KB (e.g. 150KB)
      const oversizedPayload = Buffer.alloc(150 * 1024, 0x41);
      ws.send(oversizedPayload);
    });

    ws.on("close", (code) => {
      // Code 1009 is WS_ERR_LIMIT (Message Too Big)
      assert.strictEqual(code, 1009, "Oversized payload must trigger 1009 close code");
      resolve();
    });

    ws.on("error", () => {
      // Socket error on oversized frame is expected
    });
  });
  console.log("✅ Test 5 passed: Oversized payload rejected with 1009");

  // Teardown
  server.close();
  console.log("🎉 ALL TESTS PASSED SUCCESSFULLY!");
  process.exit(0);
}

runTests().catch((err) => {
  console.error("💥 TEST FAILED:", err);
  process.exit(1);
});
