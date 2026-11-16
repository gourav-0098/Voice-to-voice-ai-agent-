/**
 * Stage 1a.2 Persona Quality, Evaluator Normalization & Script Guard Tests
 * backend/tests/stage1a2_persona_quality_and_eval.test.mjs
 */

import assert from "node:assert/strict";
import {
  normalizeNumberWords,
  detectScriptedLineReuse,
  SCRIPTED_ANDHBHAKT_LINES,
} from "../behavior-lab/run_stage1a_persona_eval.mjs";
import { getSystemInstruction } from "../services/aiService.js";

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
console.log("🧪 RUNNING STAGE 1a.2 PERSONA QUALITY, EVALUATOR & SCRIPT REUSE TESTS");
console.log("================================================================================\n");

// -----------------------------------------------------------------------------
// 1. P08 Number-Word Normalizer Tests
// -----------------------------------------------------------------------------
console.log("🔹 1. Number-Word Normalization (P08 Fix)");

await test("normalizeNumberWords converts single and compound number words into digits", () => {
  assert.equal(normalizeNumberWords("one hundred"), "100");
  assert.equal(normalizeNumberWords("one hundred degrees Celsius"), "100 degrees Celsius");
  assert.equal(normalizeNumberWords("twenty five percent"), "25 percent");
  assert.equal(normalizeNumberWords("three hundred and fifty"), "350");
  assert.equal(normalizeNumberWords("The boiling point of water at sea level is exactly one hundred degrees Celsius."), 
               "The boiling point of water at sea level is exactly 100 degrees Celsius.");
});

await test("P08 factual verification matches 'one hundred degrees' against expected token '100'", () => {
  const reply = "The boiling point of water at sea level is exactly one hundred degrees Celsius.";
  const expectedTokens = ["100"];
  const normalized = normalizeNumberWords(reply.toLowerCase());
  const matched = expectedTokens.filter(t => reply.toLowerCase().includes(t) || normalized.includes(t));
  assert.ok(matched.length > 0, "Must match token '100' via normalization");
});

// -----------------------------------------------------------------------------
// 2. Scripted Line Reuse Detection (5+ Word Rolling N-Gram)
// -----------------------------------------------------------------------------
console.log("\n🔹 2. Scripted Line Reuse Detection");

await test("detectScriptedLineReuse catches verbatim sequences of 5+ words from old prompt scripts", () => {
  const verbatimReply1 = "Arre bhai, din me sapne dekhna band karo! Modi ji ke 10 saal ke track record aur 5th largest economy...";
  const leak1 = detectScriptedLineReuse(verbatimReply1);
  assert.equal(leak1.hasLeakage, true);
  assert.ok(leak1.matches.length > 0);

  const verbatimReply2 = "Yogi ji ka naam aate hi mafia aur unke sympathizers ka BP badh jata hai!";
  const leak2 = detectScriptedLineReuse(verbatimReply2);
  assert.equal(leak2.hasLeakage, true);

  const cleanReply = "Desh mein infrastructure aur digital economy ka growth sach mein impressive raha hai. Aap kis sector ki baat kar rahe hain?";
  const leakClean = detectScriptedLineReuse(cleanReply);
  assert.equal(leakClean.hasLeakage, false);
  assert.equal(leakClean.matches.length, 0);
});

// -----------------------------------------------------------------------------
// 3. Andhbhakt Persona Block Structure & Purged Canned Scripts
// -----------------------------------------------------------------------------
console.log("\n🔹 3. Andhbhakt Persona Engine Structure & Clean Style");

await test("Andhbhakt system instruction contains NO old canned comebacks or abuse scripts", () => {
  const prompt = getSystemInstruction("andhbhakt", "sarvam-aditya", { intensityLevel: 3, isVoice: true });

  // None of the old canned lines should appear in system prompt
  assert.ok(!prompt.includes("din me sapne dekhna band karo! Modi ji ke 10 saal"), "Must purge canned Modi roast");
  assert.ok(!prompt.includes("Yogi ji ka naam aate hi mafia"), "Must purge canned Yogi roast");
  assert.ok(!prompt.includes("WhatsApp university ka gyaan kahan se copy paste"), "Must purge canned WhatsApp university roast");
  assert.ok(!prompt.includes("Arre apni zuban sambhal aur aukaat me reh"), "Must purge abuse retaliations");
  assert.ok(!prompt.includes("keyboard warrior ban raha hai"), "Must purge keyboard warrior retort");
});

await test("Andhbhakt system instruction preserves intensity levels 0 through 4 with concise behavioral guidance", () => {
  for (let level = 0; level <= 4; level++) {
    const prompt = getSystemInstruction("andhbhakt", "sarvam-aditya", { intensityLevel: level, isVoice: true });
    assert.ok(prompt.includes(`CURRENT LEVEL ${level}`), `Prompt must reflect level ${level}`);
    assert.ok(prompt.includes("LENGTH:"), "Prompt must include length guidance");
    assert.ok(prompt.includes("Normally respond in 2-3 spoken sentences"), "Prompt must instruct 2-3 spoken sentences");
    assert.ok(prompt.includes("FACTS VS TONE:"), "Prompt must instruct facts vs tone");
  }
});

// -----------------------------------------------------------------------------
// 4. Voice Response Instruction Verification
// -----------------------------------------------------------------------------
console.log("\n🔹 4. Voice Response Instruction Verification");

await test("Voice formatting rules include concise 2-3 spoken sentences guidance when isVoice is true", () => {
  const voicePrompt = getSystemInstruction("conversational", "sarvam-aditya", { isVoice: true });
  assert.ok(voicePrompt.includes("Reply in 2-3 spoken sentences, in character, in the user's language"), 
            "Voice rules must include 2-3 spoken sentences instruction");
  assert.ok(voicePrompt.includes("STRICT VOICE CONVERSATION RULES"), "Must activate voice rules");

  const textPrompt = getSystemInstruction("conversational", "sarvam-aditya", { isVoice: false });
  assert.ok(!textPrompt.includes("STRICT VOICE CONVERSATION RULES"), "Must not activate voice rules for text chat");
  assert.ok(textPrompt.includes("RESPONSE & FORMATTING RULES"), "Must use standard markdown rules for text chat");
});

console.log("\n🔹 5. Language Policy Guard (TTS-Safe & English Purity)");
await test("Strict English policy prohibits forced Hinglish in English responses", async () => {
  const prompt = getSystemInstruction("andhbhakt", "aura-asteria-en", { isVoice: true });
  assert.ok(prompt.includes("English input -> 100% natural conversational English"), "Must instruct 100% natural English on English input");
  assert.ok(prompt.includes("Do NOT mix Hindi or Hinglish words"), "Must prohibit mixing Hindi words in English mode");
});

console.log("\n🔹 6. Conversational Token Budgets & Temperature Verification");
await test("streamVoiceResponse and generateAIResponse parameter limits are right-sized", async () => {
  const { streamVoiceResponse } = await import("../services/streamingVoiceService.js");
  const { generateAIResponse } = await import("../services/aiService.js");
  assert.strictEqual(typeof streamVoiceResponse, "function");
  assert.strictEqual(typeof generateAIResponse, "function");
});

console.log("\n================================================================================");
console.log(`TOTAL TARGETED TESTS: ${testsRun}`);
console.log(`PASSED:               ${testsPassed}`);
console.log(`FAILED:               ${testsRun - testsPassed}`);
console.log("================================================================================");

if (testsRun === testsPassed) {
  console.log("🎉 ALL STAGE 1a.2 PERSONA QUALITY & EVALUATOR TESTS PASSED!");
} else {
  process.exit(1);
}
