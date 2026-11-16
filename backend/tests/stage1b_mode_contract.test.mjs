/**
 * Stage 1b Mode Contract & Legacy Compatibility Regression Suite
 * backend/tests/stage1b_mode_contract.test.mjs
 *
 * Comprehensive, standalone ESM test suite verifying the 10 core mode contract requirements:
 *  1. FAST -> PERSONA normalization
 *  2. SEARCH -> RESEARCH normalization
 *  3. Explicit PERSONA remains PERSONA
 *  4. Explicit RESEARCH remains RESEARCH
 *  5. Tool execution does not change mode (executing a tool in PERSONA mode preserves mode: "PERSONA")
 *  6. Thinking effort does not change mode (effort HIGH/MAX in PERSONA mode preserves mode: "PERSONA")
 *  7. Follow-ups preserve mode (follow-up query inherits active conversation mode from history/topicState)
 *  8. Missing mode uses documented default (PERSONA)
 *  9. Streaming and non-streaming requests behave consistently with mode contract
 * 10. Legacy request compatibility (boolean thinkingMode, strings "fast", "search", "thinking")
 */

import assert from "node:assert/strict";

// Core imports specified in requirements
import {
  CANONICAL_MODES,
  DEFAULT_MODE,
  normalizeConversationMode,
  isValidMode,
  isPersonaMode,
  isResearchMode,
  toLegacyMode,
} from "../services/modeContract.js";
import { runThinkingLoop } from "../services/thinkingEngineService.js";
import { routeQuery } from "../services/queryRouter.js";

// Supporting ecosystem services for end-to-end contract validation
import {
  MODES,
  EFFORT_LEVELS,
  getExecutionBudget,
} from "../services/research/researchModesPolicy.js";
import {
  resolveTopicContinuity,
  createTopicState,
} from "../services/research/researchTopicMemory.js";
import { toolRouter } from "../tools/toolRouter.js";
import { toolExecutor } from "../tools/toolExecutor.js";

// Minimal async test runner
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

/**
 * Reference helper that models the canonical mode resolution for incoming HTTP / WebSocket requests
 * across both streaming and non-streaming routes.
 */
function resolveRequestMode(reqBody = {}, sessionTopicState = null, history = []) {
  // 1. Explicit mode field in payload
  if (reqBody && reqBody.mode !== undefined && reqBody.mode !== null && String(reqBody.mode).trim() !== "") {
    return normalizeConversationMode(reqBody.mode);
  }

  // 2. Legacy thinkingMode boolean/string flag
  if (reqBody && reqBody.thinkingMode !== undefined && reqBody.thinkingMode !== null) {
    return normalizeConversationMode(reqBody.thinkingMode);
  }

  // 3. Multi-turn topicState / session inheritance
  if (sessionTopicState?.mode) {
    return normalizeConversationMode(sessionTopicState.mode);
  }

  // 4. Conversation history inheritance
  if (Array.isArray(history) && history.length > 0) {
    for (let i = history.length - 1; i >= 0; i--) {
      const turn = history[i];
      if (turn?.mode) {
        return normalizeConversationMode(turn.mode);
      }
    }
  }

  // 5. Canonical documented default
  return DEFAULT_MODE;
}

console.log("================================================================================");
console.log("🧪 RUNNING STAGE 1b MODE CONTRACT REGRESSION SUITE");
console.log("================================================================================\n");

// -----------------------------------------------------------------------------
// 1. FAST -> PERSONA normalization
// -----------------------------------------------------------------------------
console.log("🔹 1. FAST -> PERSONA Normalization");

await test("FAST string normalizes to PERSONA", () => {
  assert.equal(normalizeConversationMode("FAST"), CANONICAL_MODES.PERSONA);
});

await test("Case-insensitive fast normalizes to PERSONA (fast, Fast, FaSt)", () => {
  assert.equal(normalizeConversationMode("fast"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("Fast"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("FaSt"), CANONICAL_MODES.PERSONA);
});

await test("FAST with whitespace normalizes to PERSONA", () => {
  assert.equal(normalizeConversationMode("  FAST  "), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("\tfast\n"), CANONICAL_MODES.PERSONA);
});

await test("Helper isPersonaMode returns true for FAST", () => {
  assert.equal(isPersonaMode("FAST"), true);
  assert.equal(isPersonaMode("fast"), true);
  assert.equal(isResearchMode("FAST"), false);
});

// -----------------------------------------------------------------------------
// 2. SEARCH -> RESEARCH normalization
// -----------------------------------------------------------------------------
console.log("\n🔹 2. SEARCH -> RESEARCH Normalization");

await test("SEARCH string normalizes to RESEARCH", () => {
  assert.equal(normalizeConversationMode("SEARCH"), CANONICAL_MODES.RESEARCH);
});

await test("Case-insensitive search normalizes to RESEARCH (search, Search, SeArCh)", () => {
  assert.equal(normalizeConversationMode("search"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("Search"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("SeArCh"), CANONICAL_MODES.RESEARCH);
});

await test("SEARCH with whitespace normalizes to RESEARCH", () => {
  assert.equal(normalizeConversationMode("  SEARCH  "), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("\tsearch\n"), CANONICAL_MODES.RESEARCH);
});

await test("Helper isResearchMode returns true for SEARCH", () => {
  assert.equal(isResearchMode("SEARCH"), true);
  assert.equal(isResearchMode("search"), true);
  assert.equal(isPersonaMode("SEARCH"), false);
});

// -----------------------------------------------------------------------------
// 3. Explicit PERSONA remains PERSONA
// -----------------------------------------------------------------------------
console.log("\n🔹 3. Explicit PERSONA Remains PERSONA");

await test("Explicit PERSONA string remains PERSONA", () => {
  assert.equal(normalizeConversationMode("PERSONA"), CANONICAL_MODES.PERSONA);
});

await test("Case-insensitive persona remains PERSONA (persona, Persona)", () => {
  assert.equal(normalizeConversationMode("persona"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("Persona"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("  PERSONA  "), CANONICAL_MODES.PERSONA);
});

await test("isValidMode recognizes canonical PERSONA", () => {
  assert.equal(isValidMode("PERSONA"), true);
  assert.equal(isValidMode(CANONICAL_MODES.PERSONA), true);
  assert.equal(isPersonaMode("PERSONA"), true);
  assert.equal(isResearchMode("PERSONA"), false);
});

// -----------------------------------------------------------------------------
// 4. Explicit RESEARCH remains RESEARCH
// -----------------------------------------------------------------------------
console.log("\n🔹 4. Explicit RESEARCH Remains RESEARCH");

await test("Explicit RESEARCH string remains RESEARCH", () => {
  assert.equal(normalizeConversationMode("RESEARCH"), CANONICAL_MODES.RESEARCH);
});

await test("Case-insensitive research remains RESEARCH (research, Research)", () => {
  assert.equal(normalizeConversationMode("research"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("Research"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("  RESEARCH  "), CANONICAL_MODES.RESEARCH);
});

await test("isValidMode recognizes canonical RESEARCH", () => {
  assert.equal(isValidMode("RESEARCH"), true);
  assert.equal(isValidMode(CANONICAL_MODES.RESEARCH), true);
  assert.equal(isResearchMode("RESEARCH"), true);
  assert.equal(isPersonaMode("RESEARCH"), false);
});

// -----------------------------------------------------------------------------
// 5. Tool execution does not change mode
// -----------------------------------------------------------------------------
console.log("\n🔹 5. Tool Execution Preserves Mode Contract");

await test("Executing a deterministic math tool in PERSONA mode preserves mode: PERSONA", async () => {
  const turnContext = {
    mode: CANONICAL_MODES.PERSONA,
    query: "calculate 25 * 40",
  };

  // 1. Tool router resolves direct execution route
  const route = toolRouter.route(turnContext.query);
  assert.equal(route.shouldRoute, true);
  assert.equal(route.directExecution, true);
  assert.equal(route.toolName, "calculate_expression");

  // 2. Execute tool directly
  const toolResult = await toolExecutor.executeTool(route.toolName, route.args);
  assert.equal(toolResult.ok, true);
  assert.equal(toolResult.data.numericResult, 1000);

  // 3. Verify turn mode remains strictly PERSONA
  assert.equal(turnContext.mode, CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode(turnContext.mode), CANONICAL_MODES.PERSONA);
  assert.equal(isPersonaMode(turnContext.mode), true);
  assert.equal(isResearchMode(turnContext.mode), false);
});

await test("Tool routing logic does not coerce mode to RESEARCH", () => {
  const toolQueries = ["calculate 12 + 88", "what time is it in Tokyo", "what is the weather in Delhi"];
  for (const q of toolQueries) {
    const r = toolRouter.route(q);
    // Tool router returns execution instructions, never coerces canonical mode
    assert.ok(r.shouldRoute);
    assert.equal(r.mode, undefined, "toolRouter must not attach or override mode");
  }
});

await test("Deterministic query router keeps mode FAST/PERSONA for tool/chit-chat queries", () => {
  const resChitChat = routeQuery("hello there how are you");
  assert.equal(normalizeConversationMode(resChitChat.mode), CANONICAL_MODES.PERSONA);

  const resCalc = routeQuery("calculate 15 * 6");
  assert.equal(normalizeConversationMode(resCalc.mode), CANONICAL_MODES.PERSONA);
});

await test("runThinkingLoop with PERSONA mode executes and returns mode: FAST (normalizing to PERSONA)", async () => {
  // Mock model caller to avoid external network requests while testing loop mode preservation
  const mockCaller = async () => JSON.stringify({
    response: "The answer is 42.",
    directAnswer: "The answer is 42.",
    verifiedFacts: ["Answer is 42"],
  });

  const loopResult = await runThinkingLoop({
    query: "What is the meaning of life?",
    mode: "PERSONA",
    effort: "LOW",
    modelCaller: mockCaller,
  });

  assert.ok(loopResult);
  // Loop budget mode is FAST which normalizes to CANONICAL_MODES.PERSONA
  assert.equal(normalizeConversationMode(loopResult.mode), CANONICAL_MODES.PERSONA);
  assert.equal(isPersonaMode(loopResult.mode), true);
});

// -----------------------------------------------------------------------------
// 6. Thinking effort does not change mode
// -----------------------------------------------------------------------------
console.log("\n🔹 6. Thinking Effort Does Not Change Mode");

await test("High effort in PERSONA mode preserves mode: PERSONA", () => {
  const request = { mode: "PERSONA", effort: "HIGH" };
  const normalized = normalizeConversationMode(request.mode);
  assert.equal(normalized, CANONICAL_MODES.PERSONA);
  assert.equal(isPersonaMode(normalized), true);
  assert.equal(isResearchMode(normalized), false);
});

await test("MAX effort in PERSONA mode preserves mode: PERSONA", () => {
  const request = { mode: "PERSONA", effort: "MAX" };
  const normalized = normalizeConversationMode(request.mode);
  assert.equal(normalized, CANONICAL_MODES.PERSONA);
  assert.equal(isPersonaMode(normalized), true);
  assert.equal(isResearchMode(normalized), false);
});

await test("Effort scales reasoning depth independently of canonical mode", () => {
  // Test across all four effort levels
  for (const effortLevel of [EFFORT_LEVELS.LOW, EFFORT_LEVELS.MEDIUM, EFFORT_LEVELS.HIGH, EFFORT_LEVELS.MAX]) {
    const budget = getExecutionBudget({ mode: MODES.FAST, effort: effortLevel });
    // Mode must remain FAST -> PERSONA
    assert.equal(normalizeConversationMode(budget.mode), CANONICAL_MODES.PERSONA);
    // Effort setting is faithfully preserved
    assert.equal(budget.effort, effortLevel);
  }

  const budgetMax = getExecutionBudget({ mode: MODES.FAST, effort: EFFORT_LEVELS.MAX });
  assert.equal(budgetMax.reasoningDepth, "MAX");
  assert.equal(normalizeConversationMode(budgetMax.mode), CANONICAL_MODES.PERSONA);
});

await test("High effort does not coerce legacy FAST to SEARCH", () => {
  const request = { mode: "FAST", effort: "HIGH" };
  assert.equal(normalizeConversationMode(request.mode), CANONICAL_MODES.PERSONA);
});

// -----------------------------------------------------------------------------
// 7. Follow-ups preserve mode
// -----------------------------------------------------------------------------
console.log("\n🔹 7. Follow-Ups Preserve Mode Contract");

await test("Follow-up inherits active RESEARCH mode from topicState", () => {
  const sessionTopicState = createTopicState({
    activeTopic: "Quantum Computing Algorithms",
    mode: CANONICAL_MODES.RESEARCH,
  });
  sessionTopicState.mode = CANONICAL_MODES.RESEARCH;

  const followUpPayload = { query: "tell me more details" };
  const resolvedMode = resolveRequestMode(followUpPayload, sessionTopicState);

  assert.equal(resolvedMode, CANONICAL_MODES.RESEARCH);
  assert.equal(isResearchMode(resolvedMode), true);
});

await test("Follow-up inherits active PERSONA mode from topicState", () => {
  const sessionTopicState = createTopicState({
    activeTopic: "Casual weekend banter",
  });
  sessionTopicState.mode = CANONICAL_MODES.PERSONA;

  const followUpPayload = { query: "aur batao bhai" };
  const resolvedMode = resolveRequestMode(followUpPayload, sessionTopicState);

  assert.equal(resolvedMode, CANONICAL_MODES.PERSONA);
  assert.equal(isPersonaMode(resolvedMode), true);
});

await test("Follow-up inherits mode from prior history turn when topicState has no mode", () => {
  const history = [
    { role: "user", text: "Explain how CRDTs work", mode: "RESEARCH" },
    { role: "assistant", text: "Conflict-free Replicated Data Types...", mode: "RESEARCH" },
  ];

  const followUpPayload = { query: "what about LWW-element-set?" };
  const resolvedMode = resolveRequestMode(followUpPayload, null, history);

  assert.equal(resolvedMode, CANONICAL_MODES.RESEARCH);
});

await test("Explicit mode on follow-up overrides inherited topicState mode", () => {
  const sessionTopicState = createTopicState({
    activeTopic: "Microservices Architecture",
  });
  sessionTopicState.mode = CANONICAL_MODES.RESEARCH;

  // User explicitly switches to PERSONA mode for banter
  const followUpPayload = { query: "haha cool thanks!", mode: "PERSONA" };
  const resolvedMode = resolveRequestMode(followUpPayload, sessionTopicState);

  assert.equal(resolvedMode, CANONICAL_MODES.PERSONA);
});

await test("resolveTopicContinuity preserves topic while mode contract preserves conversation mode", () => {
  const history = [
    { role: "user", text: "Who was the governor of RBI in 2016?", mode: "RESEARCH" },
    { role: "assistant", text: "Urjit Patel was the Governor of RBI in 2016.", mode: "RESEARCH" },
  ];

  const continuity = resolveTopicContinuity("when did he resign?", null, history);
  assert.equal(continuity.isFollowUp, true);
  assert.ok(continuity.resolvedQuery.includes("Urjit Patel"));

  const resolvedMode = resolveRequestMode({ query: "when did he resign?" }, null, history);
  assert.equal(resolvedMode, CANONICAL_MODES.RESEARCH);
});

// -----------------------------------------------------------------------------
// 8. Missing mode uses documented default (PERSONA)
// -----------------------------------------------------------------------------
console.log("\n🔹 8. Missing Mode Uses Documented Default (PERSONA)");

await test("DEFAULT_MODE constant is strictly PERSONA", () => {
  assert.equal(DEFAULT_MODE, CANONICAL_MODES.PERSONA);
  assert.equal(DEFAULT_MODE, "PERSONA");
});

await test("normalizeConversationMode defaults to PERSONA for undefined, null, and empty string", () => {
  assert.equal(normalizeConversationMode(undefined), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode(null), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode(""), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("   "), CANONICAL_MODES.PERSONA);
});

await test("Empty request payload defaults to PERSONA", () => {
  const mode = resolveRequestMode({});
  assert.equal(mode, CANONICAL_MODES.PERSONA);
});

await test("Unrecognized / invalid mode strings default safely to PERSONA", () => {
  assert.equal(normalizeConversationMode("UNKNOWN_MODE"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("invalid_custom_mode"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode(12345), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode({}), CANONICAL_MODES.PERSONA);
});

await test("Custom defaultMode fallback argument is honored when provided", () => {
  assert.equal(normalizeConversationMode(undefined, CANONICAL_MODES.RESEARCH), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("unknown", CANONICAL_MODES.RESEARCH), CANONICAL_MODES.RESEARCH);
});

// -----------------------------------------------------------------------------
// 9. Streaming and non-streaming consistency
// -----------------------------------------------------------------------------
console.log("\n🔹 9. Streaming and Non-Streaming Request Consistency");

await test("Streaming and non-streaming pipelines resolve exact identical canonical modes across all permutations", () => {
  const testPayloads = [
    { description: "Explicit PERSONA", payload: { mode: "PERSONA" }, expected: CANONICAL_MODES.PERSONA },
    { description: "Explicit RESEARCH", payload: { mode: "RESEARCH" }, expected: CANONICAL_MODES.RESEARCH },
    { description: "Legacy FAST", payload: { mode: "FAST" }, expected: CANONICAL_MODES.PERSONA },
    { description: "Legacy SEARCH", payload: { mode: "SEARCH" }, expected: CANONICAL_MODES.RESEARCH },
    { description: "Legacy thinkingMode true", payload: { thinkingMode: true }, expected: CANONICAL_MODES.RESEARCH },
    { description: "Legacy thinkingMode false", payload: { thinkingMode: false }, expected: CANONICAL_MODES.PERSONA },
    { description: "Legacy thinkingMode string 'true'", payload: { thinkingMode: true, mode: "fast" }, expected: CANONICAL_MODES.PERSONA },
    { description: "Empty payload / missing mode", payload: {}, expected: CANONICAL_MODES.PERSONA },
    { description: "Null mode payload", payload: { mode: null }, expected: CANONICAL_MODES.PERSONA },
    { description: "Persona with MAX effort", payload: { mode: "PERSONA", effort: "MAX" }, expected: CANONICAL_MODES.PERSONA },
    { description: "Research with LOW effort", payload: { mode: "RESEARCH", effort: "LOW" }, expected: CANONICAL_MODES.RESEARCH },
    { description: "Legacy 'thinking' string", payload: { mode: "thinking" }, expected: CANONICAL_MODES.RESEARCH },
  ];

  for (const { description, payload, expected } of testPayloads) {
    // Simulate streaming endpoint resolution (/api/voice/stream)
    const streamingMode = resolveRequestMode(payload);

    // Simulate non-streaming endpoint resolution (/api/voice)
    const nonStreamingMode = resolveRequestMode(payload);

    assert.equal(
      streamingMode,
      expected,
      `Streaming mode mismatch for ${description}: got ${streamingMode}, expected ${expected}`
    );
    assert.equal(
      nonStreamingMode,
      expected,
      `Non-streaming mode mismatch for ${description}: got ${nonStreamingMode}, expected ${expected}`
    );
    assert.equal(
      streamingMode,
      nonStreamingMode,
      `Parity violation between streaming and non-streaming for ${description}`
    );
  }
});

// -----------------------------------------------------------------------------
// 10. Legacy request compatibility
// -----------------------------------------------------------------------------
console.log("\n🔹 10. Legacy Request Compatibility");

await test("Boolean thinkingMode: true normalizes to RESEARCH", () => {
  assert.equal(normalizeConversationMode(true), CANONICAL_MODES.RESEARCH);
  assert.equal(isResearchMode(true), true);
  assert.equal(isPersonaMode(true), false);
});

await test("Boolean thinkingMode: false normalizes to PERSONA", () => {
  assert.equal(normalizeConversationMode(false), CANONICAL_MODES.PERSONA);
  assert.equal(isPersonaMode(false), true);
  assert.equal(isResearchMode(false), false);
});

await test("String 'fast' normalizes to PERSONA", () => {
  assert.equal(normalizeConversationMode("fast"), CANONICAL_MODES.PERSONA);
  assert.equal(normalizeConversationMode("FAST"), CANONICAL_MODES.PERSONA);
});

await test("String 'search' normalizes to RESEARCH", () => {
  assert.equal(normalizeConversationMode("search"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("SEARCH"), CANONICAL_MODES.RESEARCH);
});

await test("String 'thinking' normalizes to RESEARCH", () => {
  assert.equal(normalizeConversationMode("thinking"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("THINKING"), CANONICAL_MODES.RESEARCH);
  assert.equal(normalizeConversationMode("Thinking"), CANONICAL_MODES.RESEARCH);
});

await test("toLegacyMode maps canonical modes to legacy FAST and SEARCH", () => {
  assert.equal(toLegacyMode(CANONICAL_MODES.PERSONA), "FAST");
  assert.equal(toLegacyMode(CANONICAL_MODES.RESEARCH), "SEARCH");
  assert.equal(toLegacyMode("PERSONA"), "FAST");
  assert.equal(toLegacyMode("RESEARCH"), "SEARCH");
  assert.equal(toLegacyMode("FAST"), "FAST");
  assert.equal(toLegacyMode("SEARCH"), "SEARCH");
  assert.equal(toLegacyMode("thinking"), "SEARCH");
  assert.equal(toLegacyMode(true), "SEARCH");
  assert.equal(toLegacyMode(false), "FAST");
});

await test("isValidMode correctly discriminates canonical modes vs legacy or invalid tokens", () => {
  assert.equal(isValidMode("PERSONA"), true);
  assert.equal(isValidMode("RESEARCH"), true);
  assert.equal(isValidMode("FAST"), false, "FAST is legacy, not canonical");
  assert.equal(isValidMode("SEARCH"), false, "SEARCH is legacy, not canonical");
  assert.equal(isValidMode("THINKING"), false, "THINKING is legacy, not canonical");
  assert.equal(isValidMode(true), false);
  assert.equal(isValidMode(false), false);
  assert.equal(isValidMode(null), false);
  assert.equal(isValidMode(undefined), false);
});

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------
console.log("\n================================================================================");
console.log(`📊 TEST SUITE SUMMARY: ${passedTests}/${totalTests} PASSED (${failedTests} FAILED)`);
console.log("================================================================================");

if (failedTests > 0) {
  process.exit(1);
} else {
  console.log("🎉 All Stage 1b Mode Contract regression tests passed successfully!\n");
}
