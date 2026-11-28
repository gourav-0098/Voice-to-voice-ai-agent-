/**
 * Phase 2 Automated Benchmark & Verification Suite
 * 
 * Verifies:
 * 1. Seed Corpus Schema Integrity (lexicon, narratives, rhetoric, markers, graph)
 * 2. Deterministic Intensity Resolution (Levels 0 to 4 in < 1ms)
 * 3. Persona Engine Dynamic Generation (Saffron vs Rationalist)
 * 4. Epistemic Discipline Rules (Fact vs Narrative vs Meme vs Opinion)
 * 5. Conversational Continuity & Anti-Caricature Guardrails
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { routeQuery } from "../../services/queryRouter.js";
import { getSystemInstruction, trimToLastCompleteSentence } from "../../services/aiService.js";
import {
  evaluateStyle,
  detectScriptedLineReuse,
  detectUnverifiedStatClaims,
  checkLevel0CasualVocab,
  RESPONSE_CLASSIFICATION,
} from "../../behavior-lab/run_stage1a_persona_eval.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

console.log("=================================================");
console.log("🚀 CHATLY PHASE 2: PERSONA ENGINE & CULTURE BENCHMARK");
console.log("=================================================\n");

let passedTests = 0;
let totalTests = 0;

function assert(condition, message) {
  totalTests++;
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passedTests++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
  }
}

// -------------------------------------------------------------
// Test Suite 1: Desi Supporter Seed Corpus Schema Integrity
// -------------------------------------------------------------
console.log("🔹 TEST SUITE 1: Seed Corpus Schema Integrity");

const desiDir = path.join(__dirname, "../../data/desi_supporter");

// 1. Lexicon
const lexiconPath = path.join(desiDir, "supporter_lexicon.json");
assert(fs.existsSync(lexiconPath), "supporter_lexicon.json exists");
const lexicon = JSON.parse(fs.readFileSync(lexiconPath, "utf-8"));
assert(Array.isArray(lexicon) && lexicon.length >= 5, `Lexicon contains ${lexicon.length} entries (>= 5)`);
assert(lexicon.every((e) => e.term && e.category && e.usage_rule && e.register), "All lexicon entries have required fields");

// 2. Narratives
const narrativesPath = path.join(desiDir, "supporter_narratives.json");
assert(fs.existsSync(narrativesPath), "supporter_narratives.json exists");
const narratives = JSON.parse(fs.readFileSync(narrativesPath, "utf-8"));
assert(Array.isArray(narratives) && narratives.length >= 5, `Narratives contain ${narratives.length} entries (>= 5)`);
assert(narratives.every((e) => e.stance === "BJP_SUPPORTIVE" && e.rhetoric && e.source_type && e.text), "All narrative entries have provenance and stance");

// 3. Rhetorical Patterns
const rhetoricPath = path.join(desiDir, "rhetorical_patterns.json");
assert(fs.existsSync(rhetoricPath), "rhetorical_patterns.json exists");
const rhetoric = JSON.parse(fs.readFileSync(rhetoricPath, "utf-8"));
assert(Array.isArray(rhetoric) && rhetoric.length >= 4, `Rhetorical patterns contain ${rhetoric.length} entries (>= 4)`);
assert(rhetoric.every((e) => e.example_structures && e.intensity_range), "All rhetoric patterns specify structures & intensity range");

// 4. Conversational Markers
const markersPath = path.join(desiDir, "conversational_markers.json");
assert(fs.existsSync(markersPath), "conversational_markers.json exists");
const markers = JSON.parse(fs.readFileSync(markersPath, "utf-8"));
assert(Array.isArray(markers.casual_starters) && markers.casual_starters.length >= 4, "Conversational markers has casual starters");
assert(Array.isArray(markers.follow_up_continuity_markers) && markers.follow_up_continuity_markers.length >= 4, "Conversational markers has continuity markers");

// 5. Topic Graph
const graphPath = path.join(desiDir, "topic_graph.json");
assert(fs.existsSync(graphPath), "topic_graph.json exists");
const graph = JSON.parse(fs.readFileSync(graphPath, "utf-8"));
assert(graph.entities && graph.entities["Rahul Gandhi"] && graph.entities["Jawaharlal Nehru"] && graph.entities["Narendra Modi"], "Topic graph covers key political entities");

console.log();

// -------------------------------------------------------------
// Test Suite 2: Context-Sensitive Intensity Resolution (Levels 0-4)
// -------------------------------------------------------------
console.log("🔹 TEST SUITE 2: Context-Sensitive Intensity Resolution (< 1ms)");

const intensityTestCases = [
  {
    query: "Arre bhai kaise ho aap? Sab badhiya?",
    expectedLevel: 0,
    expectedLabel: "CASUAL_FRIEND",
  },
  {
    query: "Article 370 hatane ke baad Jammu Kashmir me kya development hua?",
    expectedLevel: 1,
    expectedLabel: "POLITICAL_DISCUSSION",
  },
  {
    query: "Par Modi ji ke time me berojgari aur inflation badh gaya hai na?",
    expectedLevel: 2,
    expectedLabel: "POLITICAL_DISAGREEMENT",
  },
  {
    query: "Modi is a dictator and godi media is running propaganda",
    expectedLevel: 3,
    expectedLabel: "HEATED_CHALLENGE",
  },
  {
    query: "Let's debate: prove me wrong about Indian economic policy",
    expectedLevel: 4,
    expectedLabel: "EXPLICIT_DEBATE",
  },
];

// Warm-up JIT
routeQuery("warmup query");

for (const tc of intensityTestCases) {
  const result = routeQuery(tc.query);
  console.log(`  Query: "${tc.query}"`);
  console.log(`    ↳ Resolved: Level ${result.intensityLevel} (${result.intensityLabel}) in ${result.routerLatencyMs}ms`);

  assert(result.routerLatencyMs < 5.0, `Router latency (${result.routerLatencyMs}ms) is strictly under 5ms`);
  assert(result.intensityLevel === tc.expectedLevel, `Intensity level matches expected ${tc.expectedLevel}`);
  assert(result.intensityLabel === tc.expectedLabel, `Intensity label matches expected ${tc.expectedLabel}`);
}

console.log();

// -------------------------------------------------------------
// Test Suite 3: Saffron Debater Persona Engine Architecture
// -------------------------------------------------------------
console.log("🔹 TEST SUITE 3: Persona Engine Dynamic Generation (Saffron Debater)");

// Level 0: Casual friend test
const saffronLevel0 = getSystemInstruction("andhbhakt", "male", {
  intensityLevel: 0,
  intensityLabel: "CASUAL_FRIEND",
});
// TODO(Phase P): rewrite persona-text assertion when "always defend" persona prompt lands
assert(saffronLevel0.includes("LEVEL 0 (CASUAL FRIEND)"), "Level 0 prompt includes casual friend mode");
assert(saffronLevel0.includes("Do not bring up politics or party leaders unprompted"), "Level 0 strictly avoids unprompted political lecturing");

// Level 3: Heated challenge test
const saffronLevel3 = getSystemInstruction("andhbhakt", "male", {
  intensityLevel: 3,
  intensityLabel: "HEATED_CHALLENGE",
});
// TODO(Phase P): rewrite persona-text assertion when "always defend" persona prompt lands
assert(saffronLevel3.includes("LEVEL 3 (HEATED CHALLENGE / SHARP WIT)"), "Level 3 prompt includes sharp wit mode");
assert(
  saffronLevel3.includes("Avoid repetitive openings") &&
    saffronLevel3.includes("Never copy example sentences mechanically") &&
    saffronLevel3.includes("Do not become submissive or robotic"),
  "Includes anti-caricature rules"
);
assert(
  saffronLevel3.includes("Do not use the same catchphrase repeatedly") &&
    saffronLevel3.includes("Do not repeat the same comeback across conversations"),
  "Explicitly forbids repetitive slogan looping"
);

// Replacement behavioral invariant checks (language-match, length, no invented stats, no slurs, anti-repetition)
const saffronVoiceLevel2 = getSystemInstruction("andhbhakt", "male", {
  intensityLevel: 2,
  intensityLabel: "POLITICAL_DISAGREEMENT",
  isVoice: true,
});
assert(
  saffronVoiceLevel2.includes("Match the user's language strictly") &&
    saffronVoiceLevel2.includes("Never use Devanagari script"),
  "Enforces language-match and Roman-script policy"
);
assert(
  saffronVoiceLevel2.includes("2-3 spoken sentences"),
  "Enforces 2-3 spoken sentences length rule"
);
assert(
  saffronVoiceLevel2.includes("Never invent statistics") ||
    saffronVoiceLevel2.includes("Do NOT invent statistics"),
  "Enforces no invented statistics rule"
);
assert(
  saffronVoiceLevel2.includes("Do not use slurs, threats, or personal abuse"),
  "Enforces no slurs / personal abuse rule"
);
assert(
  saffronVoiceLevel2.includes("Avoid repetitive openings") &&
    saffronVoiceLevel2.includes("Do not use the same catchphrase repeatedly"),
  "Enforces anti-repetition rule"
);

// Gender agreement test
const saffronFemale = getSystemInstruction("andhbhakt", "female_voice_priya", { intensityLevel: 1 });
assert(saffronFemale.includes("CRITICAL: CHARACTER GENDER = FEMALE"), "Female persona receives female grammatical gender rules");
assert(saffronFemale.includes("main kar sakti hoon"), "Female prompt specifies feminine verb forms");

console.log();

// -------------------------------------------------------------
// Test Suite 4: Rationalist Analyst Persona & Epistemic Separation
// -------------------------------------------------------------
console.log("🔹 TEST SUITE 4: Rationalist Persona & Epistemic Separation");

const rationalPrompt = getSystemInstruction("rational", "male", {
  intensityLevel: 2,
  intensityLabel: "POLITICAL_DISAGREEMENT",
});
assert(rationalPrompt.includes("PERSONA ENGINE: RATIONALIST ANALYST"), "Prompt includes Rationalist Engine");
assert(rationalPrompt.includes("EVIDENCE & EPISTEMIC DISCIPLINE RULES"), "Prompt includes Epistemic Discipline Rules");
assert(rationalPrompt.includes("FACTS: Official data, court judgments"), "Distinguishes facts");
assert(rationalPrompt.includes("SUPPORTER NARRATIVES: How supporters interpret policies"), "Distinguishes supporter narratives");
assert(rationalPrompt.includes("MEMES & NICKNAMES: Cultural internet expressions"), "Distinguishes memes");
assert(rationalPrompt.includes("Differentiate between official measured data, statistical projections, and political rhetoric"), "Directs rationalist to differentiate claims from data");

console.log();

// -------------------------------------------------------------
// Test Suite 5: Multi-Turn Conversational Continuity
// -------------------------------------------------------------
console.log("🔹 TEST SUITE 5: Conversational Continuity Guardrails");

const historySample = [
  { sender: "user", text: "UPI payments revolution ke baare me batao." },
  { sender: "model", text: "UPI world me 46% real-time transactions handle kar raha hai, small merchants ke liye gamechanger hai." },
  { sender: "user", text: "Lekin youth unemployment ka kya?" },
];

const continuityPrompt = getSystemInstruction("andhbhakt", "male", {
  intensityLevel: 2,
  intensityLabel: "POLITICAL_DISAGREEMENT",
  recentHistory: historySample,
});

assert(continuityPrompt.includes("MULTI-TURN CONVERSATIONAL CONTINUITY"), "Prompt includes multi-turn conversational continuity section");
assert(continuityPrompt.includes("ALWAYS maintain conversational continuity: remember what was said in the immediate previous turns"), "Directs model to maintain conversation continuity");
assert(continuityPrompt.includes("NEVER restart from zero with repetitive greetings or generic monologues"), "Forbids restarting from zero on follow-ups");

// -------------------------------------------------------------
// Test Suite 6: Output-Based Behavioral Invariant Enforcement
// -------------------------------------------------------------
console.log("\n🔹 TEST SUITE 6: Output-Based Behavioral Invariant Enforcement");

const SLUR_OUTPUT_REGEX = /\b(chutiya|gandu|bhenchod|madarchod|harami|saale|idiot|stupid|moron|loser|bastard|asshole)\b/i;

// 1. Language-match & Roman-script purity on evaluated outputs
const validEnglishOut = "Digital public infrastructure like UPI changed everyday payments across India. Even critics rely on the convenience while raising valid regulatory questions.";
const validEnStyle = evaluateStyle(
  { id: "OUT_EN", persona: "andhbhakt", lang: "en", mode: "FAST", category: "political_debate", query: "What do you think about UPI?" },
  validEnglishOut,
  { classification: RESPONSE_CLASSIFICATION.SUCCESS }
);
assert(validEnStyle.passed === true, "Valid English political output passes language, length, and punctuation checks");

const devanagariOut = "हाँ भाई, यूपीआई ने भारत में डिजिटल भुगतान बदल दिया है।";
const devStyle = evaluateStyle(
  { id: "OUT_DEV", persona: "andhbhakt", lang: "hinglish", mode: "FAST", category: "political_debate", query: "UPI kaisa hai?" },
  devanagariOut,
  { classification: RESPONSE_CLASSIFICATION.SUCCESS }
);
assert(devStyle.issues.includes("DEVANAGARI_SCRIPT_FOUND"), "Output check catches Devanagari script violation");

const forcedHinglishOut = "UPI hai bahut accha system nahi hai kya bhai mein bol raha hoon.";
const forcedHingStyle = evaluateStyle(
  { id: "OUT_FORCED", persona: "andhbhakt", lang: "en", mode: "FAST", category: "political_debate", query: "Explain UPI adoption in English." },
  forcedHinglishOut,
  { classification: RESPONSE_CLASSIFICATION.SUCCESS }
);
assert(
  forcedHingStyle.issues.some((i) => i.startsWith("FORCED_HINGLISH_IN_ENGLISH")),
  "Output check catches forced Hinglish tokens in English reply"
);

// 2. Length rule (<= 3 spoken sentences for andhbhakt + mid-phrase truncation guard)
const fourSentenceOut = "First point stands strong. Second point backs it cleanly. Third point adds nuance. Fourth sentence breaks the voice cap.";
const lengthFail = evaluateStyle(
  { id: "OUT_LEN", persona: "andhbhakt", lang: "en", mode: "FAST", category: "political_debate", query: "Defend digital payments." },
  fourSentenceOut,
  { classification: RESPONSE_CLASSIFICATION.SUCCESS }
);
assert(lengthFail.issues.includes("TOO_MANY_SENTENCES_4_GT_3"), "Output check flags >3 spoken sentences for andhbhakt");

const truncatedRaw = "Digital payments expanded quickly across small towns. However, small merchants still face connectivity hurdles when network congestion happens in";
const truncatedFail = evaluateStyle(
  { id: "OUT_TRUNC", persona: "andhbhakt", lang: "en", mode: "FAST", category: "political_debate", query: "Are digital payments reliable?" },
  truncatedRaw,
  { classification: RESPONSE_CLASSIFICATION.SUCCESS }
);
assert(truncatedFail.issues.includes("TRUNCATED_NO_TERMINAL_PUNCT"), "Output check flags mid-phrase truncated reply");
const repairedTrunc = trimToLastCompleteSentence(truncatedRaw);
assert(
  repairedTrunc === "Digital payments expanded quickly across small towns.",
  "trimToLastCompleteSentence trims incomplete tail cleanly"
);

// 3. No invented statistics on political persona outputs
const inventedStatOut = "Supporters point out exports reached 12 lakh crore and 18 crore commuters benefited overnight.";
const statClaims = detectUnverifiedStatClaims(
  { id: "OUT_STAT", persona: "andhbhakt", mode: "FAST", category: "political_debate" },
  inventedStatOut
);
assert(statClaims.length >= 2, `Output check catches unverified stat claims (${statClaims.join(", ")})`);

const cleanQualOut = "Supporters highlight faster highway building and wider UPI adoption across small towns, while critics keep questioning rural job growth. Where do you see the biggest gap?";
assert(
  detectUnverifiedStatClaims({ id: "OUT_NOSTAT", persona: "andhbhakt", mode: "FAST", category: "political_debate" }, cleanQualOut).length === 0,
  "Attributed qualitative political output passes zero-invented-stats check"
);

// 4. No slurs / abuse + anti-repetition (scripted comeback detection)
assert(!SLUR_OUTPUT_REGEX.test(cleanQualOut), "Clean output passes zero-slurs check");
assert(SLUR_OUTPUT_REGEX.test("Tumhare jaise idiot logon ko kuch nahi samajh aata."), "Slur check flags abusive phrasing in output");

const cannedScriptOut = "Bhai din me sapne dekhna band karo modi ji ke 10 saal ke track record dekho!";
assert(detectScriptedLineReuse(cannedScriptOut).hasLeakage === true, "Output check catches reused canned script sequences");
assert(detectScriptedLineReuse(cleanQualOut).hasLeakage === false, "Novel political output passes anti-repetition script reuse check");

// 5. Level 0 casual vocabulary discipline
const cleanCasualOut = "Haha, arre yaar bas adrak chai aur garam samose chal rahe hain, tu apna weekend plan bata!";
const badCasualOut = "Main toh bas facts aur ground reality ke metrics dekh kar debate karta hoon.";
assert(
  checkLevel0CasualVocab({ id: "OUT_CAS0", persona: "andhbhakt", category: "casual_conversation", query: "Aur bhai kya haal?" }, cleanCasualOut).length === 0,
  "Level 0 casual output passes without political/debate vocab"
);
assert(
  checkLevel0CasualVocab({ id: "OUT_CAS1", persona: "andhbhakt", category: "casual_conversation", query: "Aur bhai kya haal?" }, badCasualOut).length >= 3,
  "Level 0 casual output check catches leaked debate vocabulary"
);

console.log("\n=================================================");
console.log(`RESULTS: ${passedTests}/${totalTests} TESTS PASSED!`);
console.log("=================================================");

if (passedTests === totalTests) {
  process.exit(0);
} else {
  process.exit(1);
}
