/**
 * Stage 1b Agent 3 Verification Suite: Thinking & Routing Integration
 * backend/tests/stage1b_agent3_thinking_routing.test.mjs
 */

import { strict as assert } from "assert";
import {
  CANONICAL_MODES,
  normalizeConversationMode,
  isPersonaMode,
  isResearchMode,
} from "../services/modeContract.js";
import { routeQuery } from "../services/queryRouter.js";
import { getSystemInstruction } from "../services/aiService.js";
import { runThinkingLoop } from "../services/thinkingEngineService.js";

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STAGE 1b AGENT 3 (THINKING & ROUTING INTEGRATION) TEST SUITE");
console.log("================================================================================\n");

// -----------------------------------------------------------------------------
// 1. Mode Contract Coordination
// -----------------------------------------------------------------------------
console.log("🔹 1. Mode Contract Coordination");

await test("CANONICAL_MODES contains PERSONA and RESEARCH", () => {
  assert.equal(CANONICAL_MODES.PERSONA, "PERSONA");
  assert.equal(CANONICAL_MODES.RESEARCH, "RESEARCH");
  assert.equal(isPersonaMode("PERSONA"), true);
  assert.equal(isPersonaMode("FAST"), true);
  assert.equal(isPersonaMode(false), true);
  assert.equal(isResearchMode("RESEARCH"), true);
  assert.equal(isResearchMode("SEARCH"), true);
  assert.equal(isResearchMode("THINKING"), true);
  assert.equal(isResearchMode(true), true);
});

// -----------------------------------------------------------------------------
// 2. Query Router Canonical and Backward-Compatible Mode Derivation
// -----------------------------------------------------------------------------
console.log("\n🔹 2. Query Router Canonical & Backward-Compatible Modes");

await test("Chit-chat returns canonicalMode: PERSONA and mode: FAST", () => {
  const r = routeQuery("hello kaise ho bhai");
  assert.equal(r.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(r.mode, "FAST");
  assert.equal(r.intent, "CHIT_CHAT");
});

await test("Memory queries return canonicalMode: PERSONA and mode: FAST", () => {
  const r = routeQuery("what did I say earlier?");
  assert.equal(r.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(r.mode, "FAST");
  assert.equal(r.intent, "MEMORY");
});

await test("Standard factual query returns canonicalMode: PERSONA and mode: FAST", () => {
  const r = routeQuery("Who is India's current Prime Minister?");
  assert.equal(r.canonicalMode, CANONICAL_MODES.PERSONA);
  assert.equal(r.mode, "FAST");
  assert.equal(r.intent, "FACTUAL_INQUIRY");
});

await test("Live breaking political queries return canonicalMode: RESEARCH and mode: SEARCH", () => {
  const r = routeQuery("What is Modi's speech today about elections?");
  assert.equal(r.canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(r.mode, "SEARCH");
});

await test("Deep verification query returns canonicalMode: RESEARCH and mode: DEEP", () => {
  const r = routeQuery("deep fact check this claim about GDP growth");
  assert.equal(r.canonicalMode, CANONICAL_MODES.RESEARCH);
  assert.equal(r.mode, "DEEP");
});

// -----------------------------------------------------------------------------
// 3. aiService.getSystemInstruction Accepts Mode Option
// -----------------------------------------------------------------------------
console.log("\n🔹 3. aiService.getSystemInstruction Mode Acceptance");

await test("getSystemInstruction accepts mode: PERSONA and injects PERSONA directive", () => {
  const casualPrompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    mode: "PERSONA",
    intensityLevel: 0,
    isVoice: true,
  });
  assert.ok(casualPrompt.includes("[OPERATING MODE: PERSONA]"));
  assert.ok(casualPrompt.includes("[PERSONA ENGINE: ANDHBHAKT — CASUAL FRIEND MODE]"));
  assert.ok(casualPrompt.includes("[STRICT VOICE CONVERSATION RULES]"));

  const debatePrompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    mode: "PERSONA",
    intensityLevel: 1,
    isVoice: true,
  });
  assert.ok(debatePrompt.includes("[OPERATING MODE: PERSONA]"));
  assert.ok(debatePrompt.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"));
  assert.ok(debatePrompt.includes("[STRICT VOICE CONVERSATION RULES]"));
});

await test("getSystemInstruction accepts mode: RESEARCH and injects RESEARCH directive", () => {
  const prompt = getSystemInstruction("conversational", "sarvam-aditya", {
    mode: "RESEARCH",
    isVoice: false,
  });
  assert.ok(prompt.includes("[OPERATING MODE: RESEARCH]"));
  assert.ok(prompt.includes("[RESPONSE & FORMATTING RULES]"));
});

// -----------------------------------------------------------------------------
// 4. runThinkingLoop Behavior in PERSONA Mode
// -----------------------------------------------------------------------------
console.log("\n🔹 4. runThinkingLoop Behavior in PERSONA Mode");

await test("PERSONA mode + HIGH/MAX effort scales reasoningDepth but output retains mode: PERSONA", async () => {
  const spyCaller = async (params) => {
    return { reply: "Detailed conversational response", model: "spy-model", provider: "spy" };
  };

  const res = await runThinkingLoop({
    query: "Explain what is quantum physics",
    persona: "conversational",
    mode: "PERSONA",
    effort: "MAX",
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.PERSONA, "Returned mode must be CANONICAL_MODES.PERSONA");
  assert.equal(res.effort, "MAX");
  assert.equal(res.reasoningDepth, "MAX");
});

await test("PERSONA mode with query complexity/length does NOT escalate to RESEARCH or multi-query loops", async () => {
  const spyCaller = async (params) => {
    return { reply: "Structured direct explanation", model: "spy-model", provider: "spy" };
  };

  // Highly complex and long prompt that in RESEARCH mode would trigger multi-query adaptive research
  const complexQuery = "Can you compare and contrast the architecture, design, and tradeoffs of microservices versus monolithic systems across multiple distributed failure domains?";
  const res = await runThinkingLoop({
    query: complexQuery,
    persona: "conversational",
    mode: "PERSONA",
    effort: "MEDIUM",
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.PERSONA, "Returned mode must be CANONICAL_MODES.PERSONA");
  // Multi-query adaptive research was not run
  assert.equal(res.sources.length, 0, "No external search citations in pure knowledge PERSONA mode");
});

await test("Deterministic single tool in PERSONA mode executes on fast path and retains mode: PERSONA", async () => {
  const spyCaller = async (params) => {
    return { reply: "2 plus 2 is 4!", model: "spy-model", provider: "spy" };
  };

  const res = await runThinkingLoop({
    query: "what is 2 + 2",
    persona: "conversational",
    mode: "PERSONA",
    effort: "HIGH",
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.PERSONA, "Single tool execution must retain mode: PERSONA");
  assert.equal(res.verification.verdict, "DIRECT_EXECUTION");
  assert.ok(res.toolTrace[0]?.tool === "calculator" || res.toolTrace[0]?.tool === "calculate_expression");
});

// -----------------------------------------------------------------------------
// 5. runThinkingLoop Behavior in RESEARCH Mode
// -----------------------------------------------------------------------------
console.log("\n🔹 5. runThinkingLoop Behavior in RESEARCH Mode");

await test("RESEARCH mode retains mode: RESEARCH across execution paths", async () => {
  const spyCaller = async (params) => {
    return { reply: "4", model: "spy-model", provider: "spy" };
  };

  const res = await runThinkingLoop({
    query: "calculate 15 * 8",
    persona: "conversational",
    mode: "RESEARCH",
    effort: "MEDIUM",
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.RESEARCH, "Deterministic tool in RESEARCH mode must retain mode: RESEARCH");
});

console.log("\n================================================================================");
console.log("🎉 ALL STAGE 1b AGENT 3 INTEGRATION TESTS COMPLETED SUCCESSFULLY");
console.log("================================================================================");
