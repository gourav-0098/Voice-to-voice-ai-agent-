/**
 * Item 1: Research Regression Test Suite
 * backend/tests/research_regression_item1.test.mjs
 *
 * Verifies the clarification rule:
 * Clarification is returned ONLY when ALL are true:
 *  1. No named entity/topic noun phrase in the query
 *  2. A deictic/pronoun reference
 *  3. No usable history
 *
 * Tests:
 *  - 50/50 Set C questions with empty history: 0 clarifications (all search)
 *  - 105/105 Question.json questions with empty history: 0 clarifications (all search)
 *  - 8 genuinely ambiguous follow-ups without history: all 8 clarify
 *  - The same 8 ambiguous follow-ups with history: all 8 resolve with active topic
 *  - P09 and self-contained questions: all search without clarification
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isFollowUpQuery,
  resolveTopicContinuity,
  hasNamedEntityOrTopic,
} from "../services/research/researchTopicMemory.js";

let testsRun = 0;
let testsPassed = 0;

async function test(name, fn) {
  testsRun++;
  try {
    await fn();
    testsPassed++;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("RUNNING ITEM 1: RESEARCH REGRESSION TEST SUITE");
console.log("================================================================================");

// 1. All 50 Set C questions with empty history must produce ZERO clarifications
console.log("\n1. All 50 Set C questions with empty history (Assert ZERO clarifications)");
const setCPath = path.resolve("backend/behavior-lab/questions/set_c_questions.json");
const setCData = JSON.parse(fs.readFileSync(setCPath, "utf8"));
const setCQuestions = setCData.questions || [];

assert.equal(setCQuestions.length, 50, "Expected exactly 50 Set C questions");

let setCClarifications = 0;
for (const q of setCQuestions) {
  const resolution = resolveTopicContinuity(q.query, null, []);
  if (resolution.requiresClarification) {
    setCClarifications++;
    console.error(`  [Set C False Clarification] ${q.id}: "${q.query}"`);
  }
}

await test("All 50 Set C questions have 0 clarifications with empty history", () => {
  assert.equal(setCClarifications, 0, `Expected 0 Set C clarifications, got ${setCClarifications}`);
});

// 2. All 105 Question.json questions with empty history must produce ZERO clarifications
console.log("\n2. All 105 Question.json questions with empty history (Assert ZERO clarifications)");
const q105Path = path.resolve("Question.json");
const q105Data = JSON.parse(fs.readFileSync(q105Path, "utf8"));
const all105 = [
  ...(q105Data.set_a_search_questions || []),
  ...(q105Data.set_b_complex_prompts || []),
];

assert.equal(all105.length, 105, "Expected exactly 105 questions in Question.json");

let q105Clarifications = 0;
for (const [idx, q] of all105.entries()) {
  const queryText = q.query || q.prompt || q.question;
  const resolution = resolveTopicContinuity(queryText, null, []);
  if (resolution.requiresClarification) {
    q105Clarifications++;
    console.error(`  [105 Set False Clarification] #${idx}: "${queryText}"`);
  }
}

await test("All 105 Question.json questions have 0 clarifications with empty history", () => {
  assert.equal(q105Clarifications, 0, `Expected 0 clarifications in 105 set, got ${q105Clarifications}`);
});

// 3. 8 Genuinely Ambiguous Follow-Ups WITHOUT history MUST clarify
console.log("\n3. 8 Genuinely Ambiguous Follow-Ups WITHOUT history (Must require clarification)");
const ambiguousFollowUps = [
  "When was he sworn in?",
  "Why did it happen?",
  "What did she say next?",
  "How much did they spend?",
  "Where was it held?",
  "What is his net worth?",
  "Unki patni kaun hai?",
  "Uske baare mein aur batao",
];

for (const query of ambiguousFollowUps) {
  await test(`Ambiguous without history requires clarification: "${query}"`, () => {
    assert.equal(hasNamedEntityOrTopic(query), false, `Expected no entity in "${query}"`);
    assert.equal(isFollowUpQuery(query), true, `Expected isFollowUpQuery=true for "${query}"`);

    const res = resolveTopicContinuity(query, null, []);
    assert.equal(res.requiresClarification, true, `Expected requiresClarification=true for "${query}"`);
    assert.equal(res.isFollowUp, true, `Expected isFollowUp=true for "${query}"`);
    assert.ok(
      typeof res.clarificationPrompt === "string" && res.clarificationPrompt.length > 0,
      `Expected non-empty clarificationPrompt for "${query}"`
    );
  });
}

// 4. The same 8 Genuinely Ambiguous Follow-Ups WITH history MUST resolve correctly
console.log("\n4. The same 8 Genuinely Ambiguous Follow-Ups WITH history (Must resolve without clarification)");
const sampleHistory = [
  { role: "user", text: "Tell me about Hakeem Jeffries" },
  {
    role: "assistant",
    text: "Hakeem Jeffries is an American politician serving as House Minority Leader.",
  },
];

for (const query of ambiguousFollowUps) {
  await test(`Ambiguous with history resolves active topic: "${query}"`, () => {
    const res = resolveTopicContinuity(query, null, sampleHistory);
    assert.equal(
      res.requiresClarification,
      false,
      `Expected requiresClarification=false for "${query}" with history`
    );
    assert.equal(res.isFollowUp, true, `Expected isFollowUp=true for "${query}"`);
    assert.ok(
      res.resolvedQuery.includes("Hakeem Jeffries"),
      `Expected resolvedQuery to incorporate active topic: got "${res.resolvedQuery}"`
    );
  });
}

// 5. P09 Guard Queries: Self-Contained Pronoun Questions MUST Search (requiresClarification: false)
console.log("\n5. P09 and Self-Contained Pronoun Queries (Must search, zero clarification)");
const selfContainedQueries = [
  {
    label: "P09 (he)",
    query:
      "Who is poised to become the first Black speaker of the House, and on what date would he be sworn in?",
  },
  {
    label: "Current PM (he)",
    query: "Who is the current Prime Minister of India, and when did he take office?",
  },
  {
    label: "First woman Nobel (she/it)",
    query: "Who was the first woman to win a Nobel Prize, and in what year did she receive it?",
  },
  {
    label: "New CEO (she)",
    query: "Who is set to become the new CEO of the company, and what changes is she expected to make?",
  },
  {
    label: "Largest river (it)",
    query: "What is the largest river in South America, and through which countries does it flow?",
  },
  {
    label: "Only ringed planet (it)",
    query:
      "Which is the only planet in our solar system with rings visible from Earth, and what is it made of?",
  },
  {
    label: "Former governor (he)",
    query: "Who was the former governor of California, and what legislation did he sign during his term?",
  },
];

for (const { label, query } of selfContainedQueries) {
  await test(`Self-contained query searches directly (${label})`, () => {
    assert.equal(hasNamedEntityOrTopic(query), true, `Expected hasNamedEntityOrTopic=true for "${query}"`);
    assert.equal(isFollowUpQuery(query), false, `Expected isFollowUpQuery=false for "${query}"`);

    const res = resolveTopicContinuity(query, null, []);
    assert.equal(res.requiresClarification, false, `Expected requiresClarification=false for "${query}"`);
    assert.equal(res.isFollowUp, false, `Expected isFollowUp=false for "${query}"`);
  });
}

console.log("\n================================================================================");
console.log(`SUMMARY: ${testsPassed}/${testsRun} tests passed.`);
console.log("================================================================================");

if (testsPassed !== testsRun) {
  process.exitCode = 1;
}
