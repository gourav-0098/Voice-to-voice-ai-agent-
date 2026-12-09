import test from "node:test";
import assert from "node:assert/strict";
import { createGeminiLiveSession } from "../services/geminiLiveVoiceService.js";

test("GeminiLiveSession.connect: rejects with timeout error when ai.live.connect hangs", async () => {
  const prevTimeout = process.env.GEMINI_LIVE_CONNECT_TIMEOUT_MS;
  process.env.GEMINI_LIVE_CONNECT_TIMEOUT_MS = "50";
  try {
    const session = createGeminiLiveSession({
      apiKey: "mock-gemini-key",
    });
    session.ai = {
      live: {
        connect: () => new Promise(() => {}),
      },
    };

    await assert.rejects(
      () => session.start(),
      /Gemini Live connect timeout after 50ms/
    );
    assert.equal(session.isConnected, false);
    assert.equal(session.isConnecting, false);
  } finally {
    if (prevTimeout === undefined) delete process.env.GEMINI_LIVE_CONNECT_TIMEOUT_MS;
    else process.env.GEMINI_LIVE_CONNECT_TIMEOUT_MS = prevTimeout;
  }
});
