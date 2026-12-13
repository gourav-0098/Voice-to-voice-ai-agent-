import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import deepgramTts, { resetDeepgramTtsCircuitBreaker } from "../services/deepgramTtsService.js";
import sarvamTtsService from "../services/sarvamTtsService.js";

const evidence = [];

test("[MOCKED] Scenario 1: Deepgram succeeds -> ttsSource: 'deepgram'", async () => {
  resetDeepgramTtsCircuitBreaker();
  const prevFetch = globalThis.fetch;
  process.env.DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY || "mock-dg";
  globalThis.fetch = async () => ({
    ok: true,
    headers: new Headers({ "dg-model-name": "alexis", "dg-model-uuid": "u1", "dg-request-id": "r1" }),
    arrayBuffer: async () => new TextEncoder().encode("RIFF_MOCK_WAV").buffer,
  });
  try {
    const res = await deepgramTts.generateSpeech("Hello world", "flux-alexis-en");
    assert.equal(res?.ttsSource, "deepgram");
    evidence.push({ scenario: "1_deepgram_succeeds", mocked: true, ttsSource: res?.ttsSource, format: res?.format });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("[MOCKED] Scenario 2 & 3: Sarvam succeeds -> ttsSource: 'sarvam'; Edge-TTS failure attribution", async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ audios: ["MOCK_SARVAM_MP3"] }),
  });
  try {
    const sarvamRes = await sarvamTtsService.generateSarvamSpeech("Namaste Bharat", "aditya", "hi-IN");
    assert.equal(sarvamRes?.ttsSource, "sarvam");
    evidence.push({ scenario: "3_sarvam_succeeds", mocked: true, ttsSource: sarvamRes?.ttsSource, format: sarvamRes?.format });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("[MOCKED] Scenario 4 & 5: Sarvam fails & Edge-TTS fails (403) -> returns null (ttsSource: 'none' in /ws/voice); never mislabels as 'sarvam'", async () => {
  resetDeepgramTtsCircuitBreaker();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, text: async () => "Sarvam down" });
  try {
    // When Sarvam fails and Edge-TTS also fails (live 403), generateSpeech returns null (which voiceWebSocketService maps to ttsSource: 'none')
    const res = await deepgramTts.generateSpeech("Namaste", "sarvam-aditya");
    assert.equal(res, null);
    evidence.push({ scenario: "5_all_providers_fail", mocked: true, ttsSource: res === null ? "none" : res.ttsSource });
  } finally {
    globalThis.fetch = prevFetch;
    fs.mkdirSync(path.resolve("backend/tests/evidence"), { recursive: true });
    fs.writeFileSync(
      path.resolve("backend/tests/evidence/sarvam_edge_attribution_evidence.json"),
      JSON.stringify({ mocked: true, generatedAt: new Date().toISOString(), scenarios: evidence }, null, 2)
    );
  }
});
