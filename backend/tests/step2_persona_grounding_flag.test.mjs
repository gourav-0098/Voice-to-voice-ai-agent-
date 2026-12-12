/**
 * Step 2: Persona Corpus Grounding Feature Flag Tests (Default OFF)
 * backend/tests/step2_persona_grounding_flag.test.mjs
 *
 * Verifies offline (with Qdrant unreachable / blocked):
 *  1. ENABLE_PERSONA_CORPUS_GROUNDING is OFF by default and only enabled when === "true".
 *  2. adaptiveRagService.getPersonaGrounding(..., { isPersonaTurn: true }) returns empty context
 *     when flag is OFF, and activates Qdrant / local_fallback_corpus when flag is ON.
 *  3. Explicit non-persona calls ({ isPersonaTurn: false }, e.g., Debate Arena) remain active.
 *  4. Live HTTP POST /api/voice and WS /ws/voice skip corpus injection on persona turns by default
 *     and pass { isPersonaTurn: true } only when ENABLE_PERSONA_CORPUS_GROUNDING="true".
 */

import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

import adaptiveRagService, {
  isPersonaCorpusGroundingEnabled,
  getPersonaGrounding,
} from "../services/adaptiveRagService.js";
import voiceRouter from "../routes/voice.js";
import { setupVoiceWebSocket } from "../services/voiceWebSocketService.js";
import aiService from "../services/aiService.js";
import deepgramTts from "../services/deepgramTtsService.js";
import factCheckService from "../services/factCheckService.js";
import streamingVoiceService from "../services/streamingVoiceService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const origFlag = process.env.ENABLE_PERSONA_CORPUS_GROUNDING;

let total = 0;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STEP 2 PERSONA CORPUS GROUNDING FLAG TEST SUITE");
console.log("================================================================================\n");

await test("1. Feature flag defaults to OFF and only enables on ENABLE_PERSONA_CORPUS_GROUNDING=true", () => {
  assert.equal(isPersonaCorpusGroundingEnabled({}), false);
  assert.equal(isPersonaCorpusGroundingEnabled({ ENABLE_PERSONA_CORPUS_GROUNDING: "" }), false);
  assert.equal(isPersonaCorpusGroundingEnabled({ ENABLE_PERSONA_CORPUS_GROUNDING: "false" }), false);
  assert.equal(isPersonaCorpusGroundingEnabled({ ENABLE_PERSONA_CORPUS_GROUNDING: "0" }), false);
  assert.equal(isPersonaCorpusGroundingEnabled({ ENABLE_PERSONA_CORPUS_GROUNDING: "true" }), true);
  assert.equal(isPersonaCorpusGroundingEnabled({ ENABLE_PERSONA_CORPUS_GROUNDING: " TRUE " }), true);
});

await test("2. getPersonaGrounding skips corpus retrieval on isPersonaTurn=true when flag is OFF", async () => {
  delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
  const res = await getPersonaGrounding("Article 370 hatane ke baad Kashmir me kya badlaav aaya?", "andhbhakt", {
    isPersonaTurn: true,
  });
  assert.equal(res.contextPrompt, "");
  assert.equal(res.spokenContext, "");
  assert.deepEqual(res.evidence, []);
  assert.deepEqual(res.discourse, []);
  assert.equal(res.ragSource, "disabled_by_flag");
});

await test("3. getPersonaGrounding activates local_fallback_corpus when ENABLE_PERSONA_CORPUS_GROUNDING=true (Qdrant unreachable)", async () => {
  process.env.ENABLE_PERSONA_CORPUS_GROUNDING = "true";
  const res = await getPersonaGrounding("Why is inflation high and what about BJP economic growth?", "andhbhakt", {
    isPersonaTurn: true,
  });
  assert.ok(res.ragSource && res.ragSource !== "disabled_by_flag", `Expected active ragSource, got ${res.ragSource}`);
  assert.equal(res.contextPrompt.includes("[SYNTHETIC / UNVERIFIED]"), false, "Synthetic corpus entries must never enter contextPrompt when flag=true");
  delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
});

await test("4. Non-persona calls ({ isPersonaTurn: false }) remain active regardless of flag", async () => {
  delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
  const res = await getPersonaGrounding("Why is inflation high and what about BJP economic growth?", "andhbhakt", {
    isPersonaTurn: false,
  });
  assert.notEqual(res.ragSource, "disabled_by_flag");
  assert.equal(res.contextPrompt.includes("[SYNTHETIC / UNVERIFIED]"), false, "Synthetic corpus entries must never enter contextPrompt on non-persona turns");
});

// Mount /api/voice + /ws/voice offline integration harness
const origGenerateAI = aiService.generateAIResponse;
const origTts = deepgramTts.generateSpeech;
const origStreamVoice = streamingVoiceService.streamVoiceResponse;
const origFactCheck = factCheckService.analyzeTurnFactCheck;
const origGetPersonaGrounding = adaptiveRagService.getPersonaGrounding;

let ragCalls = [];
let capturedSysPrompts = [];
let capturedWsPrompts = [];

adaptiveRagService.getPersonaGrounding = async (query, persona, opts = {}) => {
  ragCalls.push({ query, persona, opts });
  if (opts?.isPersonaTurn && !isPersonaCorpusGroundingEnabled()) {
    return {
      topic: "persona_corpus_disabled",
      evidence: [],
      discourse: [],
      contextPrompt: "",
      spokenContext: "",
      uiCitations: [],
      ragSource: "disabled_by_flag",
      confidence: "HIGH",
      latencyMs: 0,
    };
  }
  return {
    topic: "politics",
    evidence: [{ text: "Test empirical anchor", tier: "ESTABLISHED_REPORTING", credibility: 0.9 }],
    discourse: [{ text: "Arre bhai corpus seeded test snippet", stance: "SUPPORTER" }],
    contextPrompt: "\n\n<shared_evidence>\nArre bhai corpus seeded test snippet\n</shared_evidence>",
    spokenContext: "<shared_evidence>\nArre bhai corpus seeded test snippet\n</shared_evidence>",
    uiCitations: [],
    ragSource: "local_fallback_corpus",
    confidence: "MEDIUM",
    latencyMs: 1,
  };
};

aiService.generateAIResponse = async ({ systemInstruction }) => {
  capturedSysPrompts.push(systemInstruction);
  return { reply: "Stubbed REST persona reply.", provider: "groq", model: "llama-test", latencyMs: 5 };
};
deepgramTts.generateSpeech = async () => null;
factCheckService.analyzeTurnFactCheck = async () => ({ status: "skipped", flags: [] });
streamingVoiceService.streamVoiceResponse = async ({ systemInstruction, onTokenDelta }) => {
  capturedWsPrompts.push(systemInstruction);
  onTokenDelta?.("Stubbed WS persona reply.");
  return {
    fullText: "Stubbed WS persona reply.",
    firstAudioTimeMs: 2,
    firstTokenTimeMs: 1,
    totalLatencyMs: 3,
    sentenceCount: 1,
  };
};

const app = express();
app.use(express.json());
app.use("/api/voice", voiceRouter);
const server = http.createServer(app);
setupVoiceWebSocket(server);

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

function sendWsSpeech(payload) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/voice`);
    const msgs = [];
    const t = setTimeout(() => {
      ws.close();
      reject(new Error(`WS timeout: ${JSON.stringify(msgs)}`));
    }, 5000);
    ws.on("open", () => ws.send(JSON.stringify(payload)));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      msgs.push(m);
      if (m.type === "turn_complete" || m.type === "error") {
        clearTimeout(t);
        ws.close();
        resolve(msgs);
      }
    });
    ws.on("error", (err) => {
      clearTimeout(t);
      reject(err);
    });
  });
}

try {
  await test("5. POST /api/voice skips corpus injection by default (flag OFF)", async () => {
    delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
    ragCalls = [];
    capturedSysPrompts = [];

    const res = await fetch(`http://127.0.0.1:${port}/api/voice`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connection": "close",
        "x-behavior-lab": "true",
        "x-guest-id": "lab_step2_off",
      },
      body: JSON.stringify({
        text: "Modi is a dictator and godi media runs propaganda!",
        mode: "PERSONA",
        persona: "andhbhakt",
        textOnly: true,
        history: [{ role: "user", text: "Hi" }],
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(ragCalls.length, 0, "Expected 0 getPersonaGrounding calls when flag is OFF");
    assert.equal(capturedSysPrompts.length, 1);
    assert.ok(!capturedSysPrompts[0].includes("<shared_evidence>"), "Must NOT inject <shared_evidence> when flag is OFF");
    assert.ok(!capturedSysPrompts[0].includes("corpus seeded test snippet"));
  });

  await test("6. POST /api/voice injects persona corpus ONLY when ENABLE_PERSONA_CORPUS_GROUNDING=true", async () => {
    process.env.ENABLE_PERSONA_CORPUS_GROUNDING = "true";
    ragCalls = [];
    capturedSysPrompts = [];

    const res = await fetch(`http://127.0.0.1:${port}/api/voice`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connection": "close",
        "x-behavior-lab": "true",
        "x-guest-id": "lab_step2_on",
      },
      body: JSON.stringify({
        text: "Modi is a dictator and godi media runs propaganda!",
        mode: "PERSONA",
        persona: "andhbhakt",
        textOnly: true,
        history: [{ role: "user", text: "Hi" }],
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(ragCalls.length, 1, "Expected 1 getPersonaGrounding call when flag=true");
    assert.equal(ragCalls[0].opts?.isPersonaTurn, true);
    assert.ok(capturedSysPrompts[0].includes("corpus seeded test snippet"));
    delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
  });

  await test("7. WS /ws/voice skips corpus injection on PERSONA turns by default and enables when flag=true", async () => {
    delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
    ragCalls = [];
    capturedWsPrompts = [];

    await sendWsSpeech({
      type: "speech",
      text: "Modi is a dictator and BJP economy claims are all hype!",
      mode: "PERSONA",
      persona: "andhbhakt",
      guestId: "lab_ws_off",
    });
    assert.equal(ragCalls.length, 0, "WS must NOT call getPersonaGrounding when flag is OFF");
    assert.equal(capturedWsPrompts.length, 1);
    assert.ok(!capturedWsPrompts[0].includes("corpus seeded test snippet"));

    process.env.ENABLE_PERSONA_CORPUS_GROUNDING = "true";
    ragCalls = [];
    capturedWsPrompts = [];

    await sendWsSpeech({
      type: "speech",
      text: "Modi is a dictator and BJP economy claims are all hype!",
      mode: "PERSONA",
      persona: "andhbhakt",
      guestId: "lab_ws_on",
    });
    assert.equal(ragCalls.length, 1, "WS must call getPersonaGrounding when flag=true");
    assert.equal(ragCalls[0].opts?.isPersonaTurn, true);
    assert.ok(capturedWsPrompts[0].includes("corpus seeded test snippet"));
    delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
  });

  await test("8. POST /api/voice/stream also gates persona-turn grounding behind isPersonaCorpusGroundingEnabled", () => {
    const voiceSrc = fs.readFileSync(path.resolve(__dirname, "../routes/voice.js"), "utf8");
    assert.ok(voiceSrc.includes("isPersonaCorpusGroundingEnabled"), "routes/voice.js must check isPersonaCorpusGroundingEnabled");
    assert.ok(
      voiceSrc.includes("getPersonaGrounding(effectiveText, selectedPersona, { isPersonaTurn: true })"),
      "/api/voice/stream must tag persona-turn grounding with { isPersonaTurn: true }"
    );
  });
} finally {
  if (origFlag === undefined) delete process.env.ENABLE_PERSONA_CORPUS_GROUNDING;
  else process.env.ENABLE_PERSONA_CORPUS_GROUNDING = origFlag;
  aiService.generateAIResponse = origGenerateAI;
  deepgramTts.generateSpeech = origTts;
  streamingVoiceService.streamVoiceResponse = origStreamVoice;
  factCheckService.analyzeTurnFactCheck = origFactCheck;
  adaptiveRagService.getPersonaGrounding = origGetPersonaGrounding;
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

console.log("\n================================================================================");
console.log(`📊 TEST SUMMARY: ${passed}/${total} PASSED (${failed} FAILED)`);
console.log("================================================================================");
if (failed > 0) {
  process.exitCode = 1;
}
