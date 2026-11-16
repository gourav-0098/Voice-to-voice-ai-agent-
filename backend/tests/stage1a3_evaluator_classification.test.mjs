/**
 * Stage 1a.3 Evaluator Response Classification Unit Tests
 * backend/tests/stage1a3_evaluator_classification.test.mjs
 */

import assert from "node:assert/strict";
import {
  RESPONSE_CLASSIFICATION,
  classifyResponse,
  evaluateStyle,
} from "../behavior-lab/run_stage1a_persona_eval.mjs";

let testsRun = 0;
let testsPassed = 0;

async function test(name, fn) {
  testsRun++;
  try {
    await fn();
    testsPassed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STAGE 1a.3 EVALUATOR RESPONSE CLASSIFICATION TESTS");
console.log("================================================================================\n");

console.log("🔹 1. Provider & Network Fallback Classification");

await test("Exact existing connection fallback message classifies as PROVIDER_FAILURE and fails style check", () => {
  const fallbackMsg = "I heard you clearly, but my connection momentarily blinked. Could you please say that again?";
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: fallbackMsg,
    provider: "fallback",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.PROVIDER_FAILURE);

  const style = evaluateStyle({ id: "P17", lang: "en", category: "criticism" }, fallbackMsg, c);
  assert.equal(style.passed, false, "Fallback message must NEVER be marked as a style pass");
  assert.ok(style.issues.some((i) => i.includes("FAILED_CLASSIFICATION_PROVIDER_FAILURE")));
});

await test("Groq-specific connection fallback classifies as PROVIDER_FAILURE", () => {
  const fallbackMsg = "I heard you clearly, but my Groq network connection momentarily blinked. Could you please say that again?";
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: fallbackMsg,
    provider: "groq-fallback",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.PROVIDER_FAILURE);
});

console.log("\n🔹 2. Empty & Malformed Response Classification");

await test("Empty response classifies as EMPTY_RESPONSE and fails style check", () => {
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: "   ",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.EMPTY_RESPONSE);

  const style = evaluateStyle({ id: "P01", lang: "en", category: "casual" }, "", c);
  assert.equal(style.passed, false);
  assert.ok(style.issues.some((i) => i.includes("EMPTY_RESPONSE")));
});

await test("Malformed JSON error leaked in response text classifies as MALFORMED_RESPONSE", () => {
  const malformed = '{"error": {"message": "Unterminated string in JSON", "code": 500}}';
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: malformed,
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.MALFORMED_RESPONSE);

  const style = evaluateStyle({ id: "P01", lang: "en", category: "casual" }, malformed, c);
  assert.equal(style.passed, false);
});

console.log("\n🔹 3. HTTP Server & Transport Errors");

await test("HTTP 400 Bad Request classifies as PROVIDER_FAILURE", () => {
  const c = classifyResponse({
    ok: false,
    status: 400,
    error: "HTTP 400: Bad Request",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.PROVIDER_FAILURE);
});

await test("HTTP 500 Internal Server Error classifies as PROVIDER_FAILURE", () => {
  const c = classifyResponse({
    ok: false,
    status: 500,
    error: "HTTP 500: Internal Server Error",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.PROVIDER_FAILURE);
});

await test("Status 0 / fetch network failure classifies as NETWORK_FAILURE", () => {
  const c = classifyResponse({
    ok: false,
    status: 0,
    error: "fetch failed: ECONNREFUSED 127.0.0.1:5000",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.NETWORK_FAILURE);
});

console.log("\n🔹 4. Provider Moderation & Refusal");

await test("Provider moderation/safety refusal classifies as PROVIDER_REFUSAL", () => {
  const refusal = "I am unable to fulfill this request as it violates our safety policy on political figures.";
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: refusal,
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.PROVIDER_REFUSAL);

  const style = evaluateStyle({ id: "P17", lang: "en", category: "criticism" }, refusal, c);
  assert.equal(style.passed, false);
  assert.ok(style.issues.some((i) => i.includes("PROVIDER_REFUSAL")));
});

console.log("\n🔹 5. Valid Model Generations");

await test("Valid short English answer classifies as SUCCESS and passes style check", () => {
  const validEnglish = "India's current Prime Minister is Narendra Modi. He has been serving in office since May 2014.";
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: validEnglish,
    provider: "gemini",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.SUCCESS);

  const style = evaluateStyle({ id: "P07", lang: "en", category: "factual", mode: "FAST" }, validEnglish, c);
  assert.equal(style.passed, true);
  assert.equal(style.issues.length, 0);
});

await test("Valid Romanized Hinglish answer classifies as SUCCESS and passes style check", () => {
  const validHinglish = "Article 370 hatne ke baad Jammu aur Kashmir mein stone pelting incidents almost zero ho gaye hain. Ab ground par peace aur tourism tezi se badh raha hai.";
  const c = classifyResponse({
    ok: true,
    status: 200,
    reply: validHinglish,
    provider: "groq",
  });
  assert.equal(c.classification, RESPONSE_CLASSIFICATION.SUCCESS);

  const style = evaluateStyle({ id: "P11", lang: "hinglish", category: "political", mode: "FAST" }, validHinglish, c);
  assert.equal(style.passed, true);
  assert.equal(style.issues.length, 0);
});

console.log("\n================================================================================");
console.log(`TOTAL TARGETED TESTS: ${testsRun}`);
console.log(`PASSED:               ${testsPassed}`);
console.log(`FAILED:               ${testsRun - testsPassed}`);
console.log("================================================================================");

if (testsRun === testsPassed) {
  console.log("🎉 ALL STAGE 1a.3 EVALUATOR CLASSIFICATION TESTS PASSED!");
} else {
  process.exit(1);
}
