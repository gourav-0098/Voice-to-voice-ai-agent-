/**
 * Step 5 Verification Suite: Long Queries + HIGH Effort in PERSONA vs RESEARCH Mode
 * backend/tests/step5_persona_long_query.test.mjs
 */

import { strict as assert } from "assert";
import { CANONICAL_MODES } from "../services/modeContract.js";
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
console.log("🧪 RUNNING STEP 5: PERSONA LONG QUERY + HIGH EFFORT TEST SUITE");
console.log("================================================================================\n");

const LONG_TECHNICAL_QUERY =
  "Provide a comprehensive, in-depth architecture blueprint and 2000 words report comparing distributed event-driven microservices versus modular monoliths, including failure domains, code patterns, and trade-offs.";

await test("PERSONA mode (text, isVoice=false) + long technical query + HIGH effort preserves persona fast prompt and avoids research loops", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "Persona direct response", model: "spy-model", provider: "spy" };
  };

  const res = await runThinkingLoop({
    query: LONG_TECHNICAL_QUERY,
    persona: "andhbhakt",
    mode: "PERSONA",
    effort: "HIGH",
    isVoice: false,
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.PERSONA);
  assert.equal(res.effort, "HIGH");
  assert.equal(res.reasoningDepth, "DEEP");
  assert.equal(res.verification.verdict, "FAST_MODE_DIRECT");
  assert.equal(res.sources.length, 0);
  assert.equal(res.toolTrace.length, 0);
  assert.equal(capturedCalls.length, 1, "Expected exactly 1 direct LLM call in PERSONA mode");

  const call = capturedCalls[0];
  assert.ok(
    call.systemPrompt.includes("[OPERATING MODE: PERSONA]"),
    "System prompt must retain [OPERATING MODE: PERSONA]"
  );
  assert.ok(
    call.systemPrompt.includes("[PERSONA ENGINE: ANDHBHAKT / SAFFRON DEBATER]"),
    "System prompt must retain active persona engine"
  );
  assert.ok(
    !call.systemPrompt.includes("advanced systems and architecture AI"),
    "Must not override persona system prompt with generic systems/architecture prompt"
  );
  assert.equal(
    call.messages[call.messages.length - 1].content,
    LONG_TECHNICAL_QUERY,
    "User message must remain the raw effectiveQuery in persona fast prompt"
  );
});

await test("PERSONA mode (isVoice=true) + explicit technical report query + HIGH effort preserves persona fast prompt", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return { reply: "Spoken persona response", model: "spy-model", provider: "spy" };
  };

  const res = await runThinkingLoop({
    query: LONG_TECHNICAL_QUERY,
    persona: "andhbhakt",
    mode: "PERSONA",
    effort: "HIGH",
    isVoice: true,
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.PERSONA);
  assert.equal(res.verification.verdict, "FAST_MODE_DIRECT");
  assert.equal(res.sources.length, 0);
  assert.equal(res.toolTrace.length, 0);
  assert.equal(capturedCalls.length, 1);
  assert.ok(capturedCalls[0].systemPrompt.includes("[OPERATING MODE: PERSONA]"));
  assert.ok(capturedCalls[0].systemPrompt.includes("[STRICT VOICE CONVERSATION RULES]"));
});

await test("RESEARCH mode + long technical query + HIGH effort enters RESEARCH pipeline instead of FAST_MODE_DIRECT", async () => {
  const capturedCalls = [];
  const spyCaller = async (params) => {
    capturedCalls.push(params);
    return {
      reply: JSON.stringify({
        queries: ["microservices vs modular monolith architecture"],
        sufficient: true,
        conflicts: [],
      }),
      model: "spy-model",
      provider: "spy",
    };
  };

  const res = await runThinkingLoop({
    query: LONG_TECHNICAL_QUERY,
    persona: "conversational",
    mode: "RESEARCH",
    effort: "HIGH",
    isVoice: false,
    modelCaller: spyCaller,
  });

  assert.equal(res.mode, CANONICAL_MODES.RESEARCH);
  assert.equal(res.effort, "HIGH");
  assert.notEqual(
    res.verification.verdict,
    "FAST_MODE_DIRECT",
    "RESEARCH mode must not exit via FAST_MODE_DIRECT"
  );
  assert.ok(
    res.thinkingSteps.some((s) => s.title && s.title.includes("Activating Search Research")),
    "RESEARCH mode should activate adaptive search research"
  );
});

console.log("\n================================================================================");
console.log("🎉 STEP 5 PERSONA LONG QUERY TEST SUITE COMPLETED");
console.log("================================================================================");
