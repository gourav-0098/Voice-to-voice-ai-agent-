/**
 * Step 3b Unit Tests:
 * 1. semanticCache bypass & non-cacheability for fallback/error, PERSONA, and x-behavior-lab
 * 2. Sentence-boundary trimming on token-cap cutoff (trimToLastCompleteSentence)
 * 3. P09 regression guard in resolveTopicContinuity / isFollowUpQuery (cataphoric self-contained vs anaphoric)
 * 4. Evaluator checks: sentence count (>3), truncation, question share, opener extraction, stat-claim detector
 */

import assert from "node:assert/strict";
import { shouldBypassVoiceCache, isCacheableVoiceReply, shouldPersistVoiceTurn } from "../routes/voice.js";
import { trimToLastCompleteSentence, supportsThinkingBudgetZero } from "../services/aiService.js";
import { isFollowUpQuery, resolveTopicContinuity } from "../services/research/researchTopicMemory.js";
import {
  countSentences,
  isTruncatedReply,
  endsWithQuestion,
  extractOpener,
  detectUnverifiedStatClaims,
  evaluateStyle,
  RESPONSE_CLASSIFICATION,
} from "../behavior-lab/run_stage1a_persona_eval.mjs";

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log("🧪 RUNNING STEP 3b UNIT TESTS\n");

// 1. semanticCache guardrails
test("Disables history & memory persistence when x-behavior-lab is set", () => {
  assert.equal(shouldPersistVoiceTurn({ userId: "user_123", isLab: true }), false);
  assert.equal(shouldPersistVoiceTurn({ userId: null, isLab: false }), false);
  assert.equal(shouldPersistVoiceTurn({ userId: "user_123", isLab: false }), true);
});

test("Bypasses cache when x-behavior-lab is set", () => {
  assert.equal(shouldBypassVoiceCache({ isLab: true, canonicalMode: "RESEARCH" }), true);
  assert.equal(isCacheableVoiceReply({ reply: "Valid answer.", provider: "gemini", canonicalMode: "RESEARCH", isLab: true }), false);
});

test("Bypasses and never caches PERSONA voice replies", () => {
  assert.equal(shouldBypassVoiceCache({ isLab: false, canonicalMode: "PERSONA" }), true);
  assert.equal(isCacheableVoiceReply({ reply: "Chai peete hain bhai.", provider: "groq", canonicalMode: "PERSONA", isLab: false }), false);
});

test("Never caches fallback/error replies even in RESEARCH mode", () => {
  assert.equal(isCacheableVoiceReply({
    reply: "I heard you clearly, but my connection momentarily blinked. Could you please say that again?",
    provider: "groq",
    canonicalMode: "RESEARCH",
    isLab: false,
  }), false);
  assert.equal(isCacheableVoiceReply({
    reply: "Some text",
    provider: "fallback",
    canonicalMode: "RESEARCH",
    isLab: false,
  }), false);
  assert.equal(isCacheableVoiceReply({
    reply: "Verified answer with 2026 data.",
    provider: "gemini",
    canonicalMode: "RESEARCH",
    isLab: false,
  }), true);
});

// 2. Sentence-boundary trimming
test("supportsThinkingBudgetZero excludes flash-lite models that return 400 INVALID_ARGUMENT", () => {
  assert.equal(supportsThinkingBudgetZero("gemini-3.1-flash-lite"), true);
  assert.equal(supportsThinkingBudgetZero("gemini-2.5-flash"), true);
  assert.equal(supportsThinkingBudgetZero("gemini-3.5-flash"), true);
  assert.equal(supportsThinkingBudgetZero("gemini-3.5-flash-lite"), false);
  assert.equal(supportsThinkingBudgetZero("gemini-flash-lite-latest"), false);
});

test("trimToLastCompleteSentence trims mid-phrase cutoffs to last complete sentence", () => {
  const raw = "Narendra Modi is the Prime Minister. He took office in May 2014 and led his party to";
  assert.equal(trimToLastCompleteSentence(raw), "Narendra Modi is the Prime Minister.");
});

test("trimToLastCompleteSentence leaves complete replies untouched", () => {
  const complete = "Arre bhai, yeh toh kamaal ho gaya! Kya bolte ho?";
  assert.equal(trimToLastCompleteSentence(complete), complete);
});

// 3. P09 regression vs real ambiguity
test("P09 self-contained multi-clause question does NOT trigger follow-up clarification", () => {
  const p09 = "Who is poised to become the first Black speaker of the House, and on what date would he be sworn in?";
  assert.equal(isFollowUpQuery(p09), false);
  const res = resolveTopicContinuity(p09, null, []);
  assert.equal(res.requiresClarification, false);
  assert.equal(res.clarificationPrompt, null);
});

test("True ambiguous pronoun follow-ups without history STILL require clarification", () => {
  for (const q of ["who is his wife?", "when did he assume office?", "tell me the full story", "uske baare mein batao"]) {
    assert.equal(isFollowUpQuery(q), true, `Expected isFollowUpQuery("${q}") === true`);
    const res = resolveTopicContinuity(q, null, []);
    assert.equal(res.requiresClarification, true, `Expected clarification for "${q}"`);
  }
});

// 4. Evaluator checks
test("Evaluator counts sentences accurately (ignoring decimals) and flags >3 for andhbhakt", () => {
  assert.equal(countSentences("Revenue grew 3.64 percent. Jobs also rose. Exports hit a high. Critics still disagree."), 4);
  const res = evaluateStyle(
    { persona: "andhbhakt", mode: "FAST", category: "political_discussion", lang: "en" },
    "One. Two. Three. Four.",
    { classification: RESPONSE_CLASSIFICATION.SUCCESS }
  );
  assert.equal(res.passed, false);
  assert.ok(res.issues.some((i) => i.startsWith("TOO_MANY_SENTENCES_4_GT_3")));
});

test("Evaluator flags truncated replies with no terminal punctuation", () => {
  assert.equal(isTruncatedReply("Bhai, inflation ki baat kare"), true);
  assert.equal(isTruncatedReply("Bhai, inflation control mein hai."), false);
  const res = evaluateStyle(
    { persona: "andhbhakt", mode: "FAST", category: "disagreement_debate", lang: "hinglish" },
    "Bhai, inflation ki baat kare",
    { classification: RESPONSE_CLASSIFICATION.SUCCESS }
  );
  assert.equal(res.passed, false);
  assert.ok(res.issues.includes("TRUNCATED_NO_TERMINAL_PUNCT"));
});

test("Evaluator detects question endings and extracts openers", () => {
  assert.equal(endsWithQuestion("What do you think?"), true);
  assert.equal(endsWithQuestion("That is clear."), false);
  assert.equal(extractOpener("Bhai, infrastructure expansion ki baat!", 3), "bhai infrastructure expansion");
});

test("Evaluator stat-claim detector catches unverified stats with units in political persona replies", () => {
  const claims = detectUnverifiedStatClaims(
    { persona: "andhbhakt", mode: "FAST", category: "political_discussion" },
    "2014 mein highway speed 12 km thi, ab 34 km ho gayi aur capex 2.5 lakh crore aur 5th largest economy!"
  );
  assert.ok(claims.length >= 3, `Expected >=3 stat claims, got ${claims.length}`);
});

console.log(`\n📊 STEP 3b UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
if (failed > 0) process.exit(1);
process.exit(0);
