/**
 * P09 Follow-Up Guard & Self-Contained Pronoun Question Test Suite
 * backend/tests/p09_followup_guard.test.mjs
 *
 * Verifies:
 *  1. True ambiguous pronoun follow-ups WITHOUT conversation history still return
 *     isFollowUp: true and requiresClarification: true.
 *  2. P09 and 6 additional self-contained multi-clause questions containing he/she/it
 *     return isFollowUp: false and requiresClarification: false so they still search.
 */

import assert from "node:assert/strict";
import {
  isFollowUpQuery,
  resolveTopicContinuity,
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
console.log("RUNNING P09 FOLLOW-UP GUARD TEST SUITE");
console.log("================================================================================");

console.log("\n1. Ambiguous pronoun follow-ups WITHOUT conversation history");

const ambiguousFollowUps = [
  "When was he sworn in?",
  "Why did it happen?",
  "What did she say next?",
  "How much did they spend?",
];

for (const query of ambiguousFollowUps) {
  await test(`Ambiguous follow-up requires clarification: "${query}"`, () => {
    assert.equal(isFollowUpQuery(query), true, `Expected isFollowUpQuery("${query}") to be true`);

    const resolution = resolveTopicContinuity(query, null, []);
    assert.equal(resolution.isFollowUp, true, `Expected isFollowUp=true for "${query}"`);
    assert.equal(
      resolution.requiresClarification,
      true,
      `Expected requiresClarification=true for "${query}" without history`
    );
    assert.ok(
      typeof resolution.clarificationPrompt === "string" && resolution.clarificationPrompt.length > 0,
      `Expected non-empty clarificationPrompt for "${query}"`
    );
  });
}

console.log("\n2. P09 and 6 self-contained questions containing he/she/it");

const selfContainedQueries = [
  {
    label: "P09 (he)",
    query:
      "Who is poised to become the first Black speaker of the House, and on what date would he be sworn in?",
  },
  {
    label: "Current PM (he)",
    query:
      "Who is the current Prime Minister of India, and when did he take office?",
  },
  {
    label: "First woman Nobel (she/it)",
    query:
      "Who was the first woman to win a Nobel Prize, and in what year did she receive it?",
  },
  {
    label: "New CEO (she)",
    query:
      "Who is set to become the new CEO of the company, and what changes is she expected to make?",
  },
  {
    label: "Largest river (it)",
    query:
      "What is the largest river in South America, and through which countries does it flow?",
  },
  {
    label: "Only ringed planet (it)",
    query:
      "Which is the only planet in our solar system with rings visible from Earth, and what is it made of?",
  },
  {
    label: "Former governor (he)",
    query:
      "Who was the former governor of California, and what legislation did he sign during his term?",
  },
];

for (const { label, query } of selfContainedQueries) {
  await test(`Self-contained query still searches (${label})`, () => {
    assert.equal(isFollowUpQuery(query), false, `Expected isFollowUpQuery("${query}") to be false`);

    const resolution = resolveTopicContinuity(query, null, []);
    assert.equal(resolution.isFollowUp, false, `Expected isFollowUp=false for "${query}"`);
    assert.equal(
      resolution.requiresClarification,
      false,
      `Expected requiresClarification=false for "${query}"`
    );
    assert.equal(resolution.clarificationPrompt, null);
  });
}

console.log(`\nSummary: ${testsPassed}/${testsRun} tests passed.`);
