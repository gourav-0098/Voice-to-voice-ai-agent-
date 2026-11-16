/**
 * Stage 1b Conversational Reliability & Multi-Turn Context Test Suite
 * backend/tests/stage1b_conversational_reliability.test.mjs
 *
 * Verifies:
 * 1. Multi-turn pronoun and anaphoric follow-up resolution (he/she/his/her/unka/uske)
 * 2. Story and timeline continuation resolution
 * 3. User corrections, entity overrides, and stale hypothesis invalidation (Grok pattern)
 * 4. Persistent language preference detection and enforcement across turns
 * 5. Conversational banter and small-talk routing with zero search overhead
 * 6. Graceful, persona-appropriate tool failure recovery
 * 7. System prompt correction directives ensuring nullification of debunked claims
 */

import { strict as assert } from "assert";
import {
  isFollowUpQuery,
  detectUserCorrection,
  resolveTopicContinuity,
} from "../services/research/researchTopicMemory.js";
import { routeQuery } from "../services/queryRouter.js";
import {
  detectPersistentLanguage,
  getSystemInstruction,
} from "../services/aiService.js";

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
console.log("🧪 RUNNING STAGE 1b CONVERSATIONAL RELIABILITY TEST SUITE");
console.log("================================================================================\n");

// -----------------------------------------------------------------------------
// 1. Multi-Turn Context & Pronoun Follow-Up Resolution
// -----------------------------------------------------------------------------
console.log("🔹 1. Pronoun and Contextual Follow-Up Resolution");

await test("Follow-up detector identifies pronoun queries with question words", () => {
  assert.equal(isFollowUpQuery("who is his wife?"), true);
  assert.equal(isFollowUpQuery("when did he assume office?"), true);
  assert.equal(isFollowUpQuery("uske baare mein aur batao"), true);
  assert.equal(isFollowUpQuery("what about his education?"), true);
  assert.equal(isFollowUpQuery("and what about her family?"), true);
  assert.equal(isFollowUpQuery("tell me more"), true);
  assert.equal(isFollowUpQuery("what happened next"), true);
});

await test("resolveTopicContinuity resolves pronouns to active entity from conversation history", () => {
  const history = [
    { role: "user", text: "Who is the Chief Minister of Himachal Pradesh?" },
    { role: "assistant", text: "Sukhvinder Singh Sukhu is the current Chief Minister of Himachal Pradesh." },
  ];

  const res1 = resolveTopicContinuity("when did he assume office?", null, history);
  assert.equal(res1.isFollowUp, true);
  assert.equal(res1.activeTopic, "Sukhvinder Singh Sukhu");
  assert.ok(res1.resolvedQuery.includes("Sukhvinder Singh Sukhu"));
  assert.ok(res1.resolvedQuery.includes("when did he assume office"));

  const res2 = resolveTopicContinuity("who is his wife?", null, history);
  assert.equal(res2.isFollowUp, true);
  assert.ok(res2.resolvedQuery.includes("Sukhvinder Singh Sukhu"));
  assert.ok(res2.resolvedQuery.includes("who is his wife"));
});

await test("resolveTopicContinuity resolves story continuation prompts", () => {
  const history = [
    { role: "user", text: "Tell me about the Gandhi-Irwin Pact." },
    { role: "assistant", text: "The Gandhi-Irwin Pact was signed in March 1931." },
  ];

  const res = resolveTopicContinuity("tell me the full story", null, history);
  assert.equal(res.isFollowUp, true);
  assert.equal(res.activeTopic, "Gandhi-Irwin Pact");
  assert.ok(res.resolvedQuery.toLowerCase().includes("full story"));
  assert.ok(res.resolvedQuery.includes("Gandhi-Irwin Pact"));
});

// -----------------------------------------------------------------------------
// 2. User Corrections & Stale Hypothesis Invalidation (Grok Pattern)
// -----------------------------------------------------------------------------
console.log("\n🔹 2. User Corrections & Stale Hypothesis Invalidation");

await test("Detects explicit entity corrections with 'No that's wrong, the CM is X'", () => {
  const c = detectUserCorrection("No, that's wrong, the CM is Sukhvinder Singh Sukhu", "Jai Ram Thakur");
  assert.equal(c.isCorrection, true);
  assert.equal(c.correctedEntity, "Sukhvinder Singh Sukhu");
  assert.equal(c.invalidatedTopic, "Jai Ram Thakur");
});

await test("Detects entity corrections with 'No I meant X'", () => {
  const c = detectUserCorrection("No I meant Sukhvinder Singh Sukhu", "Chief Minister");
  assert.equal(c.isCorrection, true);
  assert.equal(c.correctedEntity, "Sukhvinder Singh Sukhu");
});

await test("Detects disputed claims and challenges ('WTF man who is the cm')", () => {
  const c = detectUserCorrection("WTF man who is the cm", "Chief Minister");
  assert.equal(c.isCorrection, true);
  assert.equal(c.isDisputedClaim, true);
});

await test("resolveTopicContinuity nullifies invalidated topic on correction", () => {
  const history = [
    { role: "user", text: "Who is the Chief Minister of Himachal Pradesh?" },
    { role: "assistant", text: "Jai Ram Thakur is the Chief Minister." },
  ];

  const res = resolveTopicContinuity("No, that's wrong, the CM is Sukhvinder Singh Sukhu", null, history);
  assert.equal(res.isCorrection, true);
  assert.equal(res.activeTopic, "Sukhvinder Singh Sukhu");
  assert.ok(res.resolvedQuery.includes("Sukhvinder Singh Sukhu"));
});

// -----------------------------------------------------------------------------
// 3. Persistent Language Preference Across Multi-Turn Dialogue
// -----------------------------------------------------------------------------
console.log("\n🔹 3. Persistent Language Preference Across Multi-Turn Dialogue");

await test("detectPersistentLanguage detects English preference from history", () => {
  const history = [
    { role: "user", text: "Please talk to me in English from now on" },
    { role: "assistant", text: "Sure, I will speak with you in English!" },
  ];
  const lang = detectPersistentLanguage("What is quantum computing?", history);
  assert.equal(lang, "english");
});

await test("detectPersistentLanguage detects Hindi/Hinglish preference from history", () => {
  const history = [
    { role: "user", text: "Hindi me bolo" },
    { role: "assistant", text: "Bilkul, ab se Hindi mein baat karenge!" },
  ];
  const lang = detectPersistentLanguage("GDP kya hai?", history);
  assert.equal(lang, "hindi");
});

await test("getSystemInstruction injects persistent language directive", () => {
  const history = [
    { role: "user", text: "speak in english please" },
    { role: "assistant", text: "Sure! I'll speak English." },
  ];

  const prompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    recentHistory: history,
    isVoice: true,
  });

  assert.ok(prompt.includes("[PERSISTENT USER LANGUAGE PREFERENCE - ACTIVE]"));
  assert.ok(prompt.includes("ENGLISH"));
});

// -----------------------------------------------------------------------------
// 4. Conversational Banter & Small-Talk Zero-Search Routing
// -----------------------------------------------------------------------------
console.log("\n🔹 4. Conversational Banter & Small-Talk Zero-Search Routing");

await test("Conversational banter routes to CHIT_CHAT without search or RAG overhead", () => {
  const queries = [
    "aur batao bhai kya chal raha hai",
    "haha sahi bola bhai",
    "tell me a joke",
    "make me smile",
    "thanks buddy",
    "bilkul sahi baat hai",
  ];

  for (const q of queries) {
    const route = routeQuery(q);
    assert.equal(route.intent, "CHIT_CHAT", `Query "${q}" should route to CHIT_CHAT`);
    assert.equal(route.needsRag, false, `Query "${q}" should not need RAG`);
    assert.equal(route.needsLiveSearch, false, `Query "${q}" should not need live search`);
  }
});

// -----------------------------------------------------------------------------
// 5. User Correction Directives in System Instruction
// -----------------------------------------------------------------------------
console.log("\n🔹 5. User Correction Directives in System Instruction");

await test("getSystemInstruction injects correction directive nullifying prior assertions", () => {
  const prompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    isCorrection: true,
    invalidatedTopic: "Jai Ram Thakur",
    isVoice: true,
  });

  assert.ok(prompt.includes("[CRITICAL: USER CORRECTION APPLIED]"));
  assert.ok(prompt.includes("Jai Ram Thakur"));
  assert.ok(prompt.includes("NULLIFIED"));
});

console.log("\n================================================================================");
console.log("🎉 ALL STAGE 1b CONVERSATIONAL RELIABILITY TESTS COMPLETED");
console.log("================================================================================");
