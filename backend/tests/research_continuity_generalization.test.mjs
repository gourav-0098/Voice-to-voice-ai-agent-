/**
 * Requirement 4: Domain-General Research Continuity & Disambiguation Offline Tests
 * backend/tests/research_continuity_generalization.test.mjs
 *
 * Strictly offline (zero network / LLM calls):
 * (a) 30 fresh ambiguous or follow-up queries NOT from Set C / Question.json:
 *     - Covers English, Hindi, Hinglish, and queries containing topic nouns ("what did the governor say about that?").
 *     - WITH usable history: ALL 30 MUST resolve to the prior active topic regardless of topic nouns.
 *     - WITHOUT history: MUST clarify if !hasNamedEntityOrTopic(q) && follow-up/deictic cue, or search as-is if hasNamedEntityOrTopic(q).
 * (b) 30 fresh self-contained questions from topic areas NOT in Set C / Question.json
 *     (science, sports, local news, tech, health — including lowercase pronoun clauses)
 *     that must NEVER clarify when history is empty.
 */

import assert from "node:assert/strict";
import {
  resolveTopicContinuity,
  hasNamedEntityOrTopic,
  isFollowUpQuery,
} from "../services/research/researchTopicMemory.js";

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failed++;
    console.error(`  FAIL: ${name}\n    ${err.message}`);
  }
}

console.log("================================================================================");
console.log("RUNNING REQUIREMENT 4: GENERALIZATION & CONTINUITY OFFLINE TEST SUITE (30 + 30)");
console.log("================================================================================");

// (a) 30 fresh ambiguous or follow-up queries (NOT from Set C or Question.json)
const thirtyFollowUps = [
  // Pure pronoun / deictic (English) - expected clarify without history
  { q: "When did he resign from the post?", expectClarifyNoHistory: true, topic: "Arvind Kejriwal" },
  { q: "Why did it fail during launch?", expectClarifyNoHistory: true, topic: "Starship Flight 9" },
  { q: "What did she announce after that?", expectClarifyNoHistory: true, topic: "Nirmala Sitharaman" },
  { q: "How long did they keep it closed?", expectClarifyNoHistory: true, topic: "Suez Canal blockage" },
  { q: "Who replaced him as captain?", expectClarifyNoHistory: true, topic: "Rohit Sharma" },
  { q: "Where was it manufactured originally?", expectClarifyNoHistory: true, topic: "Covaxin vaccine" },
  { q: "How much did she win by?", expectClarifyNoHistory: true, topic: "Mamata Banerjee" },
  { q: "Why did they overturn it later?", expectClarifyNoHistory: true, topic: " Electoral Bonds scheme" },
  { q: "Tell me more about that", expectClarifyNoHistory: true, topic: "ISRO Gaganyaan" },
  { q: "What happened after that meeting?", expectClarifyNoHistory: true, topic: "QUAD Summit" },

  // Pure pronoun / deictic (Hindi / Hinglish) - expected clarify without history
  { q: "Unki agli film kab release hogi?", expectClarifyNoHistory: true, topic: "Shah Rukh Khan" },
  { q: "Uske baad match mein kya hua?", expectClarifyNoHistory: true, topic: "IPL Qualifier" },
  { q: "Unhone yeh faisla kyun liya?", expectClarifyNoHistory: true, topic: "Ratan Tata" },
  { q: "Iska asar market par kya pada?", expectClarifyNoHistory: true, topic: "RBI repo rate cut" },
  { q: "Unka pehla reaction kya tha?", expectClarifyNoHistory: true, topic: "Neeraj Chopra" },
  { q: "Iske piche asli wajah kya thi?", expectClarifyNoHistory: true, topic: "Chennai water crisis" },
  { q: "Use team se kyun bahar kiya gaya?", expectClarifyNoHistory: true, topic: "Prithvi Shaw" },
  { q: "Aur unke parivar ne kya kaha?", expectClarifyNoHistory: true, topic: "Vinesh Phogat" },
  { q: "Puri kahani detail me batao", expectClarifyNoHistory: true, topic: "Chandrayaan landing" },
  { q: "Iski keemat kitni badh gayi?", expectClarifyNoHistory: true, topic: "Onion export ban" },

  // Queries containing TOPIC NOUNS + deictic/anaphoric cues:
  // With history: MUST resolve to prior topic regardless of topic nouns!
  // Without history: searches per rule (since concrete topic NP is present) -> expectClarifyNoHistory: false
  { q: "what did the governor say about that?", expectClarifyNoHistory: false, topic: "Karnataka floor test" },
  { q: "why did the Supreme Court stay that order?", expectClarifyNoHistory: false, topic: "Bulldozer demolition ruling" },
  { q: "did the finance ministry respond to it?", expectClarifyNoHistory: false, topic: "GST rate revision" },
  { q: "how did the opposition react after that speech?", expectClarifyNoHistory: false, topic: "Monsoon Session debate" },
  { q: "when did the central bank warn about this risk?", expectClarifyNoHistory: false, topic: "Unsecured lending surge" },
  { q: "what did the health regulator approve after that trial?", expectClarifyNoHistory: false, topic: "Dengue vaccine phase 3" },
  { q: "Uske baad city mayor ne traffic par kya bola?", expectClarifyNoHistory: true, topic: "Bengaluru Metro delay" },
  { q: "Kya railway board ne is accident ki jaanch shuru ki?", expectClarifyNoHistory: false, topic: "Odisha train derailment" },
  { q: "How many satellites did the space agency lose in that failure?", expectClarifyNoHistory: false, topic: "Vega C launch failure" },
  { q: "Did the coach defend his bowling choice after that defeat?", expectClarifyNoHistory: false, topic: "Mumbai Test loss" },
];

assert.equal(thirtyFollowUps.length, 30, "Must have exactly 30 queries in set (a)");

let aWithHistoryResolved = 0;
let aWithoutHistoryRuleMatched = 0;

console.log("\n(a) Testing 30 ambiguous/follow-up queries WITH & WITHOUT history:");
for (const item of thirtyFollowUps) {
  const history = [
    { role: "user", text: `Tell me about ${item.topic}` },
    { role: "assistant", text: `${item.topic} has been a major development recently.` },
  ];

  // WITH usable history: ALL 30 must resolve to the prior topic regardless of topic nouns
  const resWithHist = resolveTopicContinuity(item.q, null, history);
  check(`WITH history resolves "${item.q}"`, () => {
    assert.equal(resWithHist.requiresClarification, false, `Should not clarify when history exists`);
    assert.equal(resWithHist.isFollowUp, true, `Should resolve as follow-up even if topic nouns exist`);
    assert.ok(
      resWithHist.resolvedQuery.toLowerCase().includes(item.topic.toLowerCase().split(" ")[0]),
      `Expected resolvedQuery "${resWithHist.resolvedQuery}" to contain topic "${item.topic}"`
    );
    aWithHistoryResolved++;
  });

  // WITHOUT history: clarifies ONLY if !hasNamedEntityOrTopic(q) && isFollowUpQuery(q)
  const resNoHist = resolveTopicContinuity(item.q, null, []);
  check(`WITHOUT history rule check "${item.q}"`, () => {
    assert.equal(
      resNoHist.requiresClarification,
      item.expectClarifyNoHistory,
      `Expected requiresClarification=${item.expectClarification} for "${item.q}" without history (hasEntity=${hasNamedEntityOrTopic(item.q)})`
    );
    aWithoutHistoryRuleMatched++;
  });
}

// (b) 30 fresh self-contained questions across science, sports, local news, tech, health
const thirtyFreshSelfContained = [
  // Science (6)
  "how does photosynthesis convert sunlight into glucose, and where does it occur in a plant cell?",
  "What is CRISPR-Cas9 gene editing and how did Jennifer Doudna discover its bacterial mechanism?",
  "Why does Titan have liquid methane lakes, and what did the Cassini probe reveal about its atmosphere?",
  "which isotope of uranium sustains fission in most pressurized water reactors, and how is it enriched?",
  "How do deep-sea hydrothermal vents support chemosynthetic ecosystems without sunlight reaching them?",
  "Why does superconductivity emerge in niobium-titanium alloys when cooled below their critical temperature?",

  // Sports (6)
  "Which sprinter broke the women's 400m hurdles world record at the 2024 Olympics, and what time did she run?",
  "how does the Duckworth-Lewis-Stern method recalculate cricket targets when rain interrupts an innings?",
  "Why did the Indian badminton doubles pair withdraw before their All England quarterfinal?",
  "Which Bundesliga club ended Bayern Munich's title streak unbeaten, and who coached them?",
  "how does var offside semi-automated technology detect whether an attacker was ahead when the ball was kicked?",
  "Which Formula 1 constructor won the Suzuka Grand Prix after switching to hard tires early?",

  // Local news / Civic (6)
  "Why did the Pune Municipal Corporation halt tanker water supply in Wakad residential societies?",
  "how did the coastal road tunnel under Malabar Hill reduce commute times between Worli and Marine Drive?",
  "Which municipal bylaw in Bengaluru mandates rainwater harvesting pits for plots exceeding 1,200 square feet?",
  "What caused the suburban railway signalling fault near Dadar station during morning peak hours?",
  "How much property tax rebate did Ahmedabad civic authorities approve for rooftop solar installations?",
  "why did residents near Bellandur lake petition the green tribunal against untreated sewage discharge?",

  // Tech (6)
  "how does garbage collection pause-time differ between ZGC and G1GC in Java 21 when heap size grows?",
  "Why does WebAssembly run near-native speed in browsers, and how does its linear memory sandbox isolate it?",
  "What makes Rust's borrow checker reject dangling references at compile time without runtime overhead?",
  "How did Cloudflare Mitigate HTTP/2 Rapid Reset attacks, and why did it overwhelm unpatched proxies?",
  "which consensus algorithm does etcd use to replicate cluster state, and how does it handle split-brain partitions?",
  "Why do solid-state drives suffer write amplification when garbage collection relocates stale flash blocks?",

  // Health (6)
  "what causes insulin resistance in type 2 diabetes, and how does regular aerobic exercise reverse it?",
  "Why do mRNA vaccines require lipid nanoparticles to protect strands before entering muscle cells?",
  "How does chronic sleep deprivation elevate cortisol levels, and what effect does it have on blood pressure?",
  "Which vitamin deficiency causes pernicious anemia, and why do oral supplements fail without intrinsic factor?",
  "how do beta-blockers slow heart rate, and why are they prescribed cautiously in patients with asthma?",
  "What triggers plaque rupture in coronary arteries, and how do statins stabilize it over time?",
];

assert.equal(thirtyFreshSelfContained.length, 30, "Must have exactly 30 questions in set (b)");

let bNoClarificationCount = 0;
console.log("\n(b) Testing 30 fresh self-contained questions across science/sports/local/tech/health (EMPTY history):");
for (const q of thirtyFreshSelfContained) {
  const res = resolveTopicContinuity(q, null, []);
  check(`Fresh self-contained never clarifies: "${q.slice(0, 60)}..."`, () => {
    assert.equal(res.requiresClarification, false, `Must never clarify on "${q}"`);
    assert.equal(res.isFollowUp, false, `Must not be tagged follow-up when no history on "${q}"`);
    bNoClarificationCount++;
  });
}

console.log("\n================================================================================");
console.log(`(a) 30 follow-up queries WITH history resolved:     ${aWithHistoryResolved}/30`);
console.log(`(a) 30 follow-up queries WITHOUT history matched rule: ${aWithoutHistoryRuleMatched}/30`);
console.log(`(b) 30 fresh self-contained queries zero-clarified: ${bNoClarificationCount}/30`);
console.log(`TOTAL ASSERTIONS PASSED: ${passed}/90 (FAILED: ${failed})`);
console.log("================================================================================");

if (failed > 0) {
  process.exitCode = 1;
}
