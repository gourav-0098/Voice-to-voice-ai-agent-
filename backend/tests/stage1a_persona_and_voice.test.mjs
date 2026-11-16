/**
 * Stage 1a Automated Regression Test Suite
 * backend/tests/stage1a_persona_and_voice.test.mjs
 *
 * Verifies:
 *  1. isVoice: true reaches spoken-response prompt builders while default non-voice remains unchanged
 *  2. Persona propagation across Tier 1, Chitchat/Control/Capability, and FAST branches in runThinkingLoop
 *  3. Tier 2/3 research report synthesis remains untouched (no isVoice: true)
 *  4. Separation of persona, isFactual, and intensityLevel in queryRouter & aiService
 *  5. Language matching behavior (English vs Hindi/Hinglish Roman script, no Devanagari)
 *  6. Conversation history preservation and HTTP route wiring
 */

import assert from "node:assert/strict";
import aiService, { getSystemInstruction, generateAIResponse } from "../services/aiService.js";
import { routeQuery } from "../services/queryRouter.js";
import { runThinkingLoop } from "../services/thinkingEngineService.js";
import { streamVoiceResponse } from "../services/streamingVoiceService.js";
import { systemSettingsService } from "../services/systemSettingsService.js";
import { toolExecutor } from "../tools/toolExecutor.js";
import toolService from "../services/toolService.js";
import deepgramTts from "../services/deepgramTtsService.js";
import voiceRouter from "../routes/voice.js";

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STAGE 1a: PERSONA PROPAGATION, VOICE & FACTUAL/INTENSITY TESTS");
console.log("================================================================================\n");

// -----------------------------------------------------------------------------
// 1. aiService.getSystemInstruction: isVoice, Factual Separation & Language
// -----------------------------------------------------------------------------
console.log("🔹 1. System Instruction Contract (isVoice, Persona, Factual, Language)");

await test("isVoice: true activates spoken voice rules and omits markdown report rules", () => {
  const voicePrompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    isVoice: true,
    intensityLevel: 0,
    intensityLabel: "CASUAL_FRIEND",
  });
  assert.ok(voicePrompt.includes("[STRICT VOICE CONVERSATION RULES]"), "Should include strict voice rules");
  assert.ok(!voicePrompt.includes("[RESPONSE & FORMATTING RULES]"), "Should NOT include non-voice formatting rules");
});

await test("Default getSystemInstruction preserves non-voice formatting behavior", () => {
  const defaultPrompt = getSystemInstruction("conversational", "sarvam-aditya");
  assert.ok(defaultPrompt.includes("[RESPONSE & FORMATTING RULES]"), "Default must remain non-voice");
  assert.ok(!defaultPrompt.includes("[STRICT VOICE CONVERSATION RULES]"), "Default must not turn on strict voice rules globally");
});

await test("isFactual: true does NOT erase andhbhakt persona or intensityLevel", () => {
  const promptL0 = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    isFactual: true,
    intent: "FACTUAL_INQUIRY",
    intensityLevel: 0,
    intensityLabel: "CASUAL_FRIEND",
    isVoice: true,
  });
  assert.ok(promptL0.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"), "Saffron Debater identity must remain intact");
  assert.ok(!promptL0.includes("ANDHBHAKT / FRIENDLY DESI VOICE"), "Must not replace persona with muted fallback voice");
  assert.ok(promptL0.includes("[FACTUAL ACCURACY & GROUNDING MANDATE]"), "Factual accuracy rules must remain active");
  assert.ok(promptL0.includes("CURRENT LEVEL 0 (CASUAL_FRIEND)"), "Intensity Level 0 must be preserved");

  const promptL3 = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    isFactual: true,
    intent: "FACTUAL_INQUIRY",
    intensityLevel: 3,
    intensityLabel: "HEATED_CHALLENGE",
    isVoice: true,
  });
  assert.ok(promptL3.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"));
  assert.ok(promptL3.includes("CURRENT LEVEL 3 (HEATED_CHALLENGE)"), "Intensity Level 3 must stay independent of isFactual");
});

await test("Language policy enforces English matching and Roman-script Hinglish (never Devanagari)", () => {
  const voicePrompt = getSystemInstruction("andhbhakt", "sarvam-aditya", { isVoice: true });
  assert.ok(voicePrompt.includes("Match the user's language"), "Should include language matching guidance");
  assert.ok(voicePrompt.includes("without forcing Hinglish"), "Should prevent forcing Hinglish on English queries");
  assert.ok(voicePrompt.includes("Never output Devanagari Hindi characters"), "Should forbid Devanagari output");
});

// -----------------------------------------------------------------------------
// 2. queryRouter: Factual Classification vs Debate Intensity Independence
// -----------------------------------------------------------------------------
console.log("\n🔹 2. Query Router Factual / Intensity Independence");

await test("Neutral non-political factual query keeps isFactual: true and intensityLevel: 0", () => {
  const r = routeQuery("Who is India's current Prime Minister?", { persona: "andhbhakt" });
  assert.equal(r.intent, "FACTUAL_INQUIRY");
  assert.equal(r.isFactual, true);
  assert.equal(r.intensityLevel, 0);
  assert.equal(r.intensityLabel, "CASUAL_FRIEND");
});

await test("Factual query with heated challenge preserves intensityLevel: 3", () => {
  const r = routeQuery("Tell me about Yogi ji law and order, is he just a dictator?", { persona: "andhbhakt" });
  assert.equal(r.isFactual, true);
  assert.equal(r.intensityLevel, 3);
  assert.equal(r.intensityLabel, "HEATED_CHALLENGE");
});

await test("Factual political query with disagreement preserves intensityLevel: 2", () => {
  const r = routeQuery("Modi ji ke kaam ke baare mein batao, par inflation kyun badha?", { persona: "andhbhakt" });
  assert.equal(r.isFactual, true);
  assert.equal(r.intensityLevel, 2);
  assert.equal(r.intensityLabel, "POLITICAL_DISAGREEMENT");
});

await test("Explicit debate with factual pattern preserves intensityLevel: 4", () => {
  const r = routeQuery("Tell me about India's GDP, let's debate and prove me wrong", { persona: "andhbhakt" });
  assert.equal(r.isFactual, true);
  assert.equal(r.intensityLevel, 4);
  assert.equal(r.intensityLabel, "EXPLICIT_DEBATE");
});

// -----------------------------------------------------------------------------
// 3. runThinkingLoop LLM Call-Site Spy Tests (Branches A, B, C, D)
// -----------------------------------------------------------------------------
console.log("\n🔹 3. runThinkingLoop Call-Site Argument Verification");

await test("Branch A (Tier 1 Deterministic Tool): preserves persona and isVoice: true in systemPrompt", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "Aaj Thursday hai, November 12, 2026!", model: "spy-model", provider: "spy" };
  };

  await runThinkingLoop({
    query: "what is today's date",
    persona: "andhbhakt",
    voiceModel: "sarvam-aditya",
    mode: "SEARCH",
    isVoice: true,
    modelCaller: spyCaller,
  });

  assert.equal(capturedCalls.length, 1);
  const sys = capturedCalls[0].systemPrompt;
  assert.ok(sys.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"), "Tier 1 must preserve andhbhakt persona");
  assert.ok(sys.includes("[STRICT VOICE CONVERSATION RULES]"), "Tier 1 must include strict voice rules");
  assert.ok(sys.includes("[FACTUAL ACCURACY & GROUNDING MANDATE]"), "Tier 1 must retain factual grounding mandate");
});

await test("Branch B1 (Chitchat Exit): preserves persona and isVoice: true in systemPrompt", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "Doing great, bhai! What's on your mind?", model: "spy-model", provider: "spy" };
  };

  await runThinkingLoop({
    query: "hi how are you",
    persona: "andhbhakt",
    voiceModel: "sarvam-aditya",
    mode: "SEARCH",
    isVoice: true,
    modelCaller: spyCaller,
  });

  assert.equal(capturedCalls.length, 1);
  const sys = capturedCalls[0].systemPrompt;
  assert.ok(sys.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"), "Chitchat exit must preserve andhbhakt persona");
  assert.ok(sys.includes("[STRICT VOICE CONVERSATION RULES]"), "Chitchat exit must receive isVoice rules");
});

await test("Branch B2 (Capability Exit): preserves rational persona and isVoice: true", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "I am Chatly, an analytical voice assistant.", model: "spy-model", provider: "spy" };
  };

  await runThinkingLoop({
    query: "what can you do",
    persona: "rational",
    voiceModel: "sarvam-priya",
    mode: "SEARCH",
    isVoice: true,
    modelCaller: spyCaller,
  });

  assert.equal(capturedCalls.length, 1);
  const sys = capturedCalls[0].systemPrompt;
  assert.ok(sys.includes("[PERSONA ENGINE: RATIONALIST ANALYST]"), "Capability exit must preserve rational persona");
  assert.ok(sys.includes("[STRICT VOICE CONVERSATION RULES]"), "Capability exit must receive isVoice rules");
  assert.ok(sys.includes("CRITICAL: CHARACTER GENDER = FEMALE"), "Must preserve voice gender rules");
});

await test("Branch B3 (Conversational Control): language switch preserves persona", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "Sure, let's speak in English!", model: "spy-model", provider: "spy" };
  };

  await runThinkingLoop({
    query: "talk to me in english",
    persona: "andhbhakt",
    voiceModel: "sarvam-aditya",
    mode: "SEARCH",
    isVoice: true,
    modelCaller: spyCaller,
  });

  assert.equal(capturedCalls.length, 1);
  const sys = capturedCalls[0].systemPrompt;
  assert.ok(sys.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"), "Control exit must preserve persona");
  assert.ok(sys.includes("[CONVERSATIONAL CONTROL TASK]"));
});

await test("Branch C1 (FAST Knowledge Branch): preserves persona, isVoice, and intensity", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "Because shorter blue wavelengths scatter more.", model: "spy-model", provider: "spy" };
  };

  await runThinkingLoop({
    query: "Article 370 hatane ke baad Jammu Kashmir me kya development hua?",
    persona: "andhbhakt",
    voiceModel: "sarvam-aditya",
    mode: "FAST",
    effort: "LOW",
    isVoice: true,
    modelCaller: spyCaller,
  });

  assert.equal(capturedCalls.length, 1);
  const sys = capturedCalls[0].systemPrompt;
  assert.ok(sys.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"), "FAST branch must preserve andhbhakt persona");
  assert.ok(sys.includes("[STRICT VOICE CONVERSATION RULES]"), "FAST branch must include strict voice rules");
  assert.ok(sys.includes("CURRENT LEVEL 1 (POLITICAL_DISCUSSION)"), "FAST branch must preserve intensityLevel 1");
});

await test("Branch C2 (FAST Single-Search Current Fact): preserves persona and isVoice", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "India won the match today!", model: "spy-model", provider: "spy" };
  };

  const origExecute = toolExecutor.executeTool.bind(toolExecutor);
  toolExecutor.executeTool = async () => ({
    ok: true,
    voiceSummary: "India won today's cricket match by 5 wickets.",
    sources: [],
  });

  try {
    await runThinkingLoop({
      query: "Who is the current CEO of Nvidia?",
      persona: "andhbhakt",
      voiceModel: "sarvam-aditya",
      mode: "FAST",
      effort: "MEDIUM",
      isVoice: true,
      modelCaller: spyCaller,
    });
  } finally {
    toolExecutor.executeTool = origExecute;
  }

  assert.equal(capturedCalls.length, 1);
  const sys = capturedCalls[0].systemPrompt;
  assert.ok(sys.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"), "FAST search branch must preserve persona");
  assert.ok(sys.includes("[STRICT VOICE CONVERSATION RULES]"), "FAST search branch must include voice rules");
  assert.ok(sys.includes("[FACTUAL ACCURACY & GROUNDING MANDATE]"), "FAST search branch must keep factual mandate");
});

await test("Branch D (Tier 2/3 Research Synthesis): untouched in Stage 1a (no isVoice: true)", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    const uMsg = params.messages?.[0]?.content || "";
    if (uMsg.includes("sub-queries") || params.systemPrompt?.includes("Planner") || uMsg.includes("JSON")) {
      return { reply: JSON.stringify({ subQueries: ["Semiconductor supply chain 2026"], reasoning: "check" }), model: "spy", provider: "spy" };
    }
    return { reply: "Neutral synthesized research conclusion.", model: "spy", provider: "spy" };
  };

  const origExecute = toolExecutor.executeTool.bind(toolExecutor);
  toolExecutor.executeTool = async () => ({
    ok: true,
    voiceSummary: "Reuters reports semiconductor supply chain shifts in 2026.",
    sources: [{ title: "Reuters", url: "https://reuters.com/tech/2026" }],
    data: { results: [{ title: "Reuters", url: "https://reuters.com/tech/2026", snippet: "Semiconductor supply chain shifts in 2026." }] },
  });

  try {
    await runThinkingLoop({
      query: "Analyze global semiconductor supply chain shifts in 2026",
      persona: "andhbhakt",
      voiceModel: "sarvam-aditya",
      mode: "SEARCH",
      effort: "LOW",
      isVoice: true,
      modelCaller: spyCaller,
    });
  } finally {
    toolExecutor.executeTool = origExecute;
  }

  const finalSynthCall = capturedCalls[capturedCalls.length - 1];
  assert.ok(finalSynthCall, "Research synthesis call should have executed");
  assert.ok(
    !finalSynthCall.systemPrompt.includes("[STRICT VOICE CONVERSATION RULES]"),
    "Tier 2/3 research synthesis must NOT receive isVoice: true rules in Stage 1a"
  );
  assert.ok(
    finalSynthCall.systemPrompt.includes("intelligent conversational AI") || finalSynthCall.systemPrompt.includes("intelligent research"),
    "Tier 2/3 research synthesis systemPrompt must remain untouched for Stage 1c"
  );
});

// -----------------------------------------------------------------------------
// 4. streamVoiceResponse + History & Route Wiring Verification
// -----------------------------------------------------------------------------
console.log("\n🔹 4. Streaming Voice & Express Route Wiring");

await test("streamVoiceResponse forwards persona systemInstruction, isVoice rules, and conversation history", async () => {
  const origGenerate = aiService.generateAIResponse;
  const origPrimary = systemSettingsService.getPrimaryModel;
  let capturedArgs = null;

  systemSettingsService.getPrimaryModel = () => "gemini";
  aiService.generateAIResponse = async (args) => {
    capturedArgs = args;
    return { reply: "Arre bhai, follow-up bilkul clear hai!", model: "mock-gemini", provider: "gemini" };
  };

  try {
    const history = [
      { role: "user", text: "Who is India's Prime Minister?" },
      { role: "assistant", text: "Narendra Modi ji is India's Prime Minister." },
    ];
    const sys = getSystemInstruction("andhbhakt", "sarvam-aditya", {
      intensityLevel: 2,
      intensityLabel: "POLITICAL_DISAGREEMENT",
      recentHistory: history,
      intent: "POLITICAL_DEBATE",
      isFactual: true,
      isVoice: true,
    });

    await streamVoiceResponse({
      prompt: "Par inflation ke baare mein kya?",
      history,
      systemInstruction: sys,
      voiceModel: "sarvam-aditya",
      skipAudio: true,
      forceGroq: false,
    });
  } finally {
    aiService.generateAIResponse = origGenerate;
    systemSettingsService.getPrimaryModel = origPrimary;
  }

  assert.ok(capturedArgs, "aiService.generateAIResponse should have been invoked");
  assert.equal(capturedArgs.history.length, 2, "Conversation history must remain intact");
  assert.ok(capturedArgs.systemInstruction.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"));
  assert.ok(capturedArgs.systemInstruction.includes("[STRICT VOICE CONVERSATION RULES]"));
  assert.ok(capturedArgs.systemInstruction.includes("CURRENT LEVEL 2 (POLITICAL_DISAGREEMENT)"));
});

await test("POST /api/voice/stream passes isVoice: true, persona, and independent intensity/isFactual", async () => {
  const streamLayer = voiceRouter.stack.find((l) => l.route?.path === "/stream" && l.route.methods.post);
  assert.ok(streamLayer, "POST /stream route must exist on voiceRouter");

  const handler = streamLayer.route.stack[streamLayer.route.stack.length - 1].handle;
  const origGetSys = aiService.getSystemInstruction;
  const origGenerate = aiService.generateAIResponse;
  const origPrimary = systemSettingsService.getPrimaryModel;
  const origSearchWeb = toolService.searchWebDetailed;

  let capturedSysCall = null;
  systemSettingsService.getPrimaryModel = () => "gemini";
  toolService.searchWebDetailed = async () => ({
    text: "Narendra Modi has been serving as Prime Minister of India.",
    results: [{ title: "PMIndia", url: "https://pmindia.gov.in", snippet: "Narendra Modi is Prime Minister of India." }],
  });
  aiService.getSystemInstruction = (personaKey, voiceModel, opts) => {
    capturedSysCall = { personaKey, voiceModel, opts };
    return origGetSys(personaKey, voiceModel, opts);
  };
  aiService.generateAIResponse = async () => ({
    reply: "Narendra Modi is the Prime Minister of India.",
    model: "mock-gemini",
    provider: "gemini",
  });

  const sseChunks = [];
  const mockReq = {
    body: {
      text: "Who is India's current Prime Minister?",
      persona: "andhbhakt",
      voiceModel: "sarvam-aditya",
      mode: "FAST",
      effort: "LOW",
      skipAudio: true,
    },
    headers: { "x-behavior-lab": "true" },
    ip: "127.0.0.1",
  };
  const mockRes = {
    writableEnded: false,
    writableFinished: false,
    destroyed: false,
    statusCode: 200,
    setHeader() {},
    flushHeaders() {},
    on() {},
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.jsonBody = obj; return this; },
    write(chunk) { sseChunks.push(chunk); },
    end() { this.writableEnded = true; this.writableFinished = true; },
  };

  try {
    await handler(mockReq, mockRes);
  } finally {
    aiService.getSystemInstruction = origGetSys;
    aiService.generateAIResponse = origGenerate;
    systemSettingsService.getPrimaryModel = origPrimary;
    toolService.searchWebDetailed = origSearchWeb;
  }

  assert.ok(capturedSysCall, "Route must invoke aiService.getSystemInstruction");
  assert.equal(capturedSysCall.personaKey, "andhbhakt");
  assert.equal(capturedSysCall.opts.isVoice, true, "Spoken SSE route must pass isVoice: true when textOnly is not set");
  assert.equal(capturedSysCall.opts.isFactual, true, "Factual flag must be preserved");
  assert.ok(sseChunks.join("").includes("event: done"), "Route must emit done SSE event");
});

await test("POST /api/voice/stream respects textOnly: true by keeping isVoice: false", async () => {
  const streamLayer = voiceRouter.stack.find((l) => l.route?.path === "/stream" && l.route.methods.post);
  const handler = streamLayer.route.stack[streamLayer.route.stack.length - 1].handle;
  const origGetSys = aiService.getSystemInstruction;
  const origGenerate = aiService.generateAIResponse;
  const origPrimary = systemSettingsService.getPrimaryModel;
  const origSearchWeb = toolService.searchWebDetailed;

  let capturedSysCall = null;
  systemSettingsService.getPrimaryModel = () => "gemini";
  toolService.searchWebDetailed = async () => ({
    text: "Narendra Modi has been serving as Prime Minister of India.",
    results: [{ title: "PMIndia", url: "https://pmindia.gov.in", snippet: "Narendra Modi is Prime Minister of India." }],
  });
  aiService.getSystemInstruction = (personaKey, voiceModel, opts) => {
    capturedSysCall = { personaKey, voiceModel, opts };
    return origGetSys(personaKey, voiceModel, opts);
  };
  aiService.generateAIResponse = async () => ({
    reply: "Narendra Modi is the current Prime Minister of India.",
    model: "mock-gemini",
    provider: "gemini",
  });

  const mockReq = {
    body: {
      text: "Who is India's current Prime Minister?",
      persona: "rational",
      voiceModel: "sarvam-aditya",
      mode: "FAST",
      effort: "LOW",
      skipAudio: true,
      textOnly: true,
    },
    headers: { "x-behavior-lab": "true" },
    ip: "127.0.0.1",
  };
  const mockRes = {
    writableEnded: false,
    writableFinished: false,
    destroyed: false,
    statusCode: 200,
    setHeader() {},
    flushHeaders() {},
    on() {},
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.jsonBody = obj; return this; },
    write() {},
    end() { this.writableEnded = true; this.writableFinished = true; },
  };

  try {
    await handler(mockReq, mockRes);
  } finally {
    aiService.getSystemInstruction = origGetSys;
    aiService.generateAIResponse = origGenerate;
    systemSettingsService.getPrimaryModel = origPrimary;
    toolService.searchWebDetailed = origSearchWeb;
  }

  assert.ok(capturedSysCall);
  assert.equal(capturedSysCall.personaKey, "rational");
  assert.equal(capturedSysCall.opts.isVoice, false, "textOnly: true must keep isVoice: false");
});

await test("Legacy POST /api/voice passes isVoice: true, persona, and intensity", async () => {
  const legacyLayer = voiceRouter.stack.find((l) => l.route?.path === "/" && l.route.methods.post);
  assert.ok(legacyLayer, "POST / route must exist on voiceRouter");
  const handler = legacyLayer.route.stack[legacyLayer.route.stack.length - 1].handle;

  const origGetSys = aiService.getSystemInstruction;
  const origGenerate = aiService.generateAIResponse;
  const origTts = deepgramTts.generateSpeech;

  let capturedSysCall = null;
  deepgramTts.generateSpeech = async () => null;
  aiService.getSystemInstruction = (personaKey, voiceModel, opts) => {
    capturedSysCall = { personaKey, voiceModel, opts };
    return origGetSys(personaKey, voiceModel, opts);
  };
  aiService.generateAIResponse = async () => ({
    reply: "Modi ji ki sarkar me digital payments aur highways record speed pe badhe hain!",
    provider: "gemini",
    model: "mock-gemini",
    latencyMs: 50,
  });

  const mockReq = {
    body: {
      text: "Modi ji ke kaam ke baare mein batao, par inflation kyun badha?",
      persona: "andhbhakt",
      voiceModel: "sarvam-aditya",
    },
    headers: { "x-behavior-lab": "true" },
    ip: "127.0.0.1",
  };
  const mockRes = {
    statusCode: 200,
    jsonBody: null,
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.jsonBody = obj; return this; },
  };

  try {
    await handler(mockReq, mockRes);
  } finally {
    aiService.getSystemInstruction = origGetSys;
    aiService.generateAIResponse = origGenerate;
    deepgramTts.generateSpeech = origTts;
  }

  assert.ok(capturedSysCall, "Legacy route must call getSystemInstruction");
  assert.equal(capturedSysCall.personaKey, "andhbhakt");
  assert.equal(capturedSysCall.opts.isVoice, true, "Legacy voice route must pass isVoice: true");
  assert.equal(capturedSysCall.opts.isFactual, true);
  assert.equal(capturedSysCall.opts.intensityLevel, 2, "Must preserve POLITICAL_DISAGREEMENT intensity 2");
  assert.equal(mockRes.jsonBody?.status, "success");
});

console.log("\n================================================================================");
console.log(`STAGE 1a TEST SUMMARY: ${passed}/${total} PASSED`);
console.log("================================================================================");
process.exit(passed === total ? 0 : 1);
