import assert from "node:assert";
import GeminiLiveVoiceSession, {
  createGeminiLiveSession,
  AUDIO_INPUT_FORMAT,
  AUDIO_OUTPUT_FORMAT,
  SUPPORTED_GEMINI_LIVE_VOICES,
  SUPPORTED_GEMINI_LIVE_MODELS,
  DEFAULT_GEMINI_LIVE_MODEL,
  DEFAULT_GEMINI_LIVE_VOICE,
} from "../services/geminiLiveVoiceService.js";

async function runTests() {
  console.log("🧪 [TEST] Starting GeminiLiveVoiceSession Verification...");

  // 1. Verify Exports
  assert.strictEqual(typeof GeminiLiveVoiceSession, "function", "GeminiLiveVoiceSession should be a class/function");
  assert.strictEqual(typeof createGeminiLiveSession, "function", "createGeminiLiveSession should be a factory function");
  assert.strictEqual(AUDIO_INPUT_FORMAT.sampleRate, 16000, "Input audio should be 16kHz");
  assert.strictEqual(AUDIO_OUTPUT_FORMAT.sampleRate, 24000, "Output audio should be 24kHz");
  assert.ok(SUPPORTED_GEMINI_LIVE_VOICES.includes("Aoede"), "Aoede should be supported voice");
  assert.ok(SUPPORTED_GEMINI_LIVE_MODELS.includes("gemini-3.8-live"), "gemini-3.8-live should be supported");
  console.log("✅ 1. Exports and constants verified.");

  // 2. Verify Instantiation & Options
  const session = createGeminiLiveSession({
    model: "gemini-3.8-live",
    voiceName: "Puck",
    persona: "andhbhakt",
  });
  assert.strictEqual(session.model, "gemini-3.8-live");
  assert.strictEqual(session.voiceName, "Puck");
  assert.strictEqual(session.persona, "andhbhakt");
  console.log("✅ 2. Instantiation & Options verified.");

  // 3. Verify Persona / System Instruction resolution
  const sysInst = session._resolveSystemInstruction();
  assert.ok(typeof sysInst === "string" && sysInst.length > 20, "System instruction should be non-empty");
  assert.ok(sysInst.includes("Chatly") || sysInst.includes("BJP"), "Should contain Chatly persona prompt");
  console.log("✅ 3. Persona / System Instruction resolution verified.");

  // 4. Verify Event Handling via Mock Messages in _handleMessage
  let receivedAudio = null;
  let receivedOutputTranscript = null;
  let receivedInputTranscript = null;
  let receivedInterrupted = false;
  let receivedTurnComplete = false;

  session.on("audio", (data) => {
    receivedAudio = data;
  });
  session.on("outputTranscription", (text) => {
    receivedOutputTranscript = text;
  });
  session.on("inputTranscription", (text) => {
    receivedInputTranscript = text;
  });
  session.on("interrupted", () => {
    receivedInterrupted = true;
  });
  session.on("turnComplete", () => {
    receivedTurnComplete = true;
  });

  // Mock serverContent message with audio, transcript, interrupted, turnComplete
  session._handleMessage({
    serverContent: {
      modelTurn: {
        parts: [
          { inlineData: { data: "AQIDBA==" } } // base64 dummy
        ]
      },
      outputTranscription: { text: "Namaste, how can I help you?" },
      inputTranscription: { text: "Hello Chatly" },
      interrupted: true,
      turnComplete: true,
    }
  });

  assert.strictEqual(receivedAudio, "AQIDBA==", "Audio chunk should match payload");
  assert.strictEqual(receivedOutputTranscript, "Namaste, how can I help you?", "Output transcript should match");
  assert.strictEqual(receivedInputTranscript, "Hello Chatly", "Input transcript should match");
  assert.strictEqual(receivedInterrupted, true, "Interrupted event should fire");
  assert.strictEqual(receivedTurnComplete, true, "TurnComplete event should fire");
  console.log("✅ 4. Event processing in _handleMessage verified.");

  // 5. Verify Public Methods with Mock Session
  const mockCalls = [];
  session.session = {
    sendRealtimeInput: (params) => {
      mockCalls.push(params);
    },
    close: () => {
      mockCalls.push({ closed: true });
    }
  };
  session.isConnected = true;

  // Test sendAudioChunk (with string, Buffer, Uint8Array)
  session.sendAudioChunk("dGVzdA==");
  session.sendAudioChunk(Buffer.from("buffer_test"));
  session.sendAudioChunk(new Uint8Array([1, 2, 3, 4]));

  assert.strictEqual(mockCalls.length, 3);
  assert.strictEqual(mockCalls[0].audio.mimeType, "audio/pcm;rate=16000");
  assert.strictEqual(mockCalls[0].audio.data, "dGVzdA==");
  assert.strictEqual(mockCalls[1].audio.data, Buffer.from("buffer_test").toString("base64"));
  assert.strictEqual(mockCalls[2].audio.data, Buffer.from([1, 2, 3, 4]).toString("base64"));

  // Test sendAudioStreamEnd
  session.sendAudioStreamEnd();
  assert.strictEqual(mockCalls[3].audioStreamEnd, true);

  // Test sendTextMessage
  session.sendTextMessage("Testing live text input");
  assert.strictEqual(mockCalls[4].text, "Testing live text input");

  // Test interrupt
  let interruptFired = false;
  session.on("interrupted", () => { interruptFired = true; });
  session.interrupt();
  assert.strictEqual(interruptFired, true);

  // Test close
  session.close();
  assert.strictEqual(session.isConnected, false);
  assert.strictEqual(session.session, null);
  console.log("✅ 5. Public methods (sendAudioChunk, sendAudioStreamEnd, sendTextMessage, interrupt, close) verified.");

  // 6. Verify Error Resiliency
  let errorHandled = false;
  session.on("error", (err) => {
    errorHandled = true;
    assert.ok(err.message.includes("Test simulated error"));
  });
  session._handleError(new Error("Test simulated error"));
  assert.strictEqual(errorHandled, true);
  console.log("✅ 6. Error resiliency verified.");

  console.log("\n🎉 ALL TESTS PASSED SUCCESSFULLY!");
}

runTests().catch((err) => {
  console.error("❌ Test failed:", err);
  process.exit(1);
});
