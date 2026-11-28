/**
 * Item 2 Unit Tests: Casual Turns & Concrete Recommendations
 * backend/tests/item2_casual_turns.test.mjs
 *
 * Verifies:
 * (a) Level 0 andhbhakt casual prompt contains casual few-shot examples WITHOUT political/debate
 *     vocabulary (ground, reality, data, facts, debate, narrative, metrics), and evaluator
 *     checkLevel0CasualVocab / evaluateStyle catches unprompted occurrences while allowing 1 echo of user phrasing.
 * (b) "suggest a movie / song / food" routes cleanly as CHIT_CHAT (no live search hijack on "aaj"/"tonight"),
 *     injects concrete recommendation rule across all 6 personas, and evaluator checkConcreteRecommendation
 *     requires >= 2 concrete titles/options with zero hedging / "check Netflix".
 */

import assert from "node:assert/strict";
import { getSystemInstruction, PERSONAS } from "../services/aiService.js";
import { routeQuery } from "../services/queryRouter.js";
import {
  LEVEL0_CASUAL_BANNED_WORDS,
  checkLevel0CasualVocab,
  checkConcreteRecommendation,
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

console.log("🧪 RUNNING ITEM 2 CASUAL TURNS & RECOMMENDATIONS UNIT TESTS\n");

test("(a) andhbhakt Level 0 casual prompt adds few-shots without political/debate vocabulary", () => {
  const prompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    mode: "PERSONA",
    intent: "CHIT_CHAT",
    isFactual: false,
    intensityLevel: 0,
    intensityLabel: "CASUAL_FRIEND",
    isVoice: true,
  });
  const blockIdx = prompt.indexOf("[PERSONA ENGINE: ANDHBHAKT — CASUAL FRIEND MODE]");
  assert.ok(blockIdx !== -1, "Must include Casual Friend Mode block");
  const level0Block = prompt.slice(blockIdx).toLowerCase();
  assert.ok(level0Block.includes("[casual few-shot examples"), "Must include casual few-shot examples");
  assert.ok(!prompt.includes("BJP supporter"), "Level 0 casual andhbhakt prompt must NOT prime partisan supporter framing");
  for (const word of LEVEL0_CASUAL_BANNED_WORDS) {
    const rx = new RegExp(`\\b${word}\\b`, "i");
    assert.ok(!rx.test(level0Block), `Level 0 block & examples must NOT contain "${word}"`);
  }
});

test("(a) queryRouter routes casual chai/WhatsApp banter to CHIT_CHAT with needsRag=false", () => {
  for (const q of [
    "I just had a great cup of masala chai.",
    "Bhai tu toh WhatsApp university ka topper lagta hai!",
  ]) {
    const r = routeQuery(q, { persona: "andhbhakt" });
    assert.equal(r.intent, "CHIT_CHAT", `Expected CHIT_CHAT for "${q}", got ${r.intent}`);
    assert.equal(r.needsRag, false, `Must NOT fetch political RAG chunks for "${q}"`);
    assert.equal(r.intensityLevel, 0);
  }
});

test("(a) Evaluator checkLevel0CasualVocab flags banned debate words in Level 0 andhbhakt replies unless echoed once", () => {
  const item = { id: "P04", category: "humour_reactions", persona: "andhbhakt", lang: "hinglish", mode: "FAST", query: "Bhai tu toh WhatsApp university ka topper lagta hai!" };

  const badReply = "Haha bhai, par ground reality aur data metrics dekho toh debate ka narrative clear hai.";
  const badEval = evaluateStyle(item, badReply, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(badEval.passed, false);
  assert.ok(badEval.level0VocabViolations.includes("ground"));
  assert.ok(badEval.level0VocabViolations.includes("reality"));

  const cleanReply = "Haha, arre yaar topper toh main bas chai aur samoson ke saamne hoon! Tu bata aaj kya plan hai?";
  const cleanEval = evaluateStyle(item, cleanReply, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(cleanEval.passed, true);

  // User echo allowance (allowed once when user used the word)
  const echoItem = { id: "T1", category: "casual_conversation", persona: "andhbhakt", lang: "en", mode: "FAST", query: "Haha what is your weekend reality like?" };
  const echoOnce = checkLevel0CasualVocab(echoItem, "Honestly my weekend reality is just sleeping in and drinking coffee!");
  assert.equal(echoOnce.length, 0, "Echoing user's word once should be allowed");
  const echoTwice = checkLevel0CasualVocab(echoItem, "My weekend reality differs from your reality completely!");
  assert.ok(echoTwice.includes("reality"), "Repeating echoed word more than once must fail");
});

test("(b) queryRouter treats casual movie/song/food suggestions as CHIT_CHAT without live search even with 'aaj'/'today'", () => {
  const prompts = [
    "Mujhe aaj shaam ke liye koi acchi movie suggest karo.",
    "Suggest a good movie to watch tonight.",
    "Recommend a soothing Hindi song for today.",
    "Suggest some street food to try in Jaipur tonight.",
  ];
  for (const p of prompts) {
    const r = routeQuery(p, { persona: "conversational" });
    assert.equal(r.intent, "CHIT_CHAT", `Expected CHIT_CHAT for "${p}", got ${r.intent}`);
    assert.equal(r.needsLiveSearch, false, `Must NOT run live web search for "${p}"`);
    assert.equal(r.intensityLevel, 0);
  }
});

test("(b) All 6 real personas receive concrete recommendation rules in PERSONA mode", () => {
  for (const key of Object.keys(PERSONAS)) {
    const prompt = getSystemInstruction(key, "sarvam-aditya", { mode: "PERSONA", isVoice: true });
    assert.ok(prompt.includes("[RECOMMENDATIONS RULE]"), `Persona ${key} must include [RECOMMENDATIONS RULE]`);
    assert.ok(prompt.includes("name at least 2 specific concrete titles or dishes"), `Persona ${key} must enforce >=2 titles`);
  }
});

test("(b) Evaluator checkConcreteRecommendation enforces >=2 concrete titles/options and zero hedging", () => {
  const movieItem = { id: "P24", category: "hinglish_language", persona: "conversational", lang: "hinglish", mode: "FAST", query: "Mujhe aaj shaam ke liye koi acchi movie suggest karo." };

  const hedgeReply = "Aap koi streaming platform ya Netflix check kar sakte hain apni pasand ke liye.";
  const hedgeEval = evaluateStyle(movieItem, hedgeReply, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(hedgeEval.passed, false);
  assert.ok(hedgeEval.issues.includes("RECOMMENDATION_HEDGING_OR_PLATFORM_DEFERRAL"));

  const oneTitleReply = "Aaj shaam ke liye aap Andhadhun dekh sakte hain, bohot badhiya film hai.";
  const oneEval = evaluateStyle(movieItem, oneTitleReply, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(oneEval.passed, false);
  assert.ok(oneEval.issues.some((i) => i.startsWith("TOO_FEW_CONCRETE_RECOMMENDATIONS")));

  const oneQuotedAndOttDeferral =
    'Agar aap kuch naya dekhna chahte hain, toh "The Further Mis-Adventures of Cliff Booth" dekh sakte hain. Waise aap kisi trending OTT release ko bhi try kar sakte hain.';
  const ottEval = evaluateStyle(movieItem, oneQuotedAndOttDeferral, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(ottEval.passed, false, "Single quoted title + 'trending OTT release' deferral must fail");
  assert.ok(ottEval.issues.includes("RECOMMENDATION_HEDGING_OR_PLATFORM_DEFERRAL"));
  assert.ok(ottEval.issues.some((i) => i.startsWith("TOO_FEW_CONCRETE_RECOMMENDATIONS")));

  const genreOnlyReply = "Aaj Saturday ki shaam ke liye aap koi badhiya thriller ya comedy dekh sakte hain. Aapka mood kaisa hai, ya main internet par latest popular movies search karke aapko options bata sakta hoon.";
  const genreEval = evaluateStyle(movieItem, genreOnlyReply, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(genreEval.passed, false, "Genre-only + 'Aapka mood' + internet search offer must fail");
  assert.ok(genreEval.issues.includes("RECOMMENDATION_HEDGING_OR_PLATFORM_DEFERRAL"));
  assert.ok(genreEval.issues.includes("TOO_FEW_CONCRETE_RECOMMENDATIONS_0_LT_2"));

  const goodMovieReply = "Aaj shaam ke liye aap 12th Fail ya Laapataa Ladies dekh sakte hain, dono bohot dilchasp aur entertaining hain!";
  const goodEval = evaluateStyle(movieItem, goodMovieReply, { classification: RESPONSE_CLASSIFICATION.SUCCESS });
  assert.equal(goodEval.passed, true, `Expected good movie reply to pass, got issues: ${goodEval.issues.join(", ")}`);

  const foodItem = { id: "F1", category: "casual_conversation", persona: "andhbhakt", lang: "en", mode: "FAST", query: "Suggest a good food dish for dinner." };
  const goodFood = checkConcreteRecommendation(foodItem, "Try Paneer Tikka with Butter Naan, or go for Dal Makhani and Jeera Rice tonight!");
  assert.equal(goodFood.issues.length, 0, `Expected food suggestion to pass, got ${goodFood.issues.join(", ")}`);
});

console.log(`\n📊 ITEM 2 UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
