/**
 * Item 1 Unit Tests: Evaluator Word-Boundary Matching & Raw Evidence Dump Metrics
 * backend/tests/item1_evaluator_word_boundary.test.mjs
 */

import assert from "node:assert/strict";
import {
  evaluateResponse,
  matchesTermBoundary,
  isRawEvidenceDump,
  computeRunMetrics,
} from "../behavior-lab/evaluator.mjs";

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

console.log("🧪 RUNNING ITEM 1 EVALUATOR WORD-BOUNDARY & EVIDENCE DUMP TESTS\n");

test("matchesTermBoundary rejects substring false positives and matches whole tokens", () => {
  assert.equal(matchesTermBoundary("Trump said that Democrats did well.", "hat"), false);
  assert.equal(matchesTermBoundary("Trump posted a photo of a red 'VETO' hat.", "hat"), true);

  assert.equal(matchesTermBoundary("Yesterday he saw with his own eyes.", "yes"), false);
  assert.equal(matchesTermBoundary("Yes, Georgia and Texas flipped.", "yes"), true);

  assert.equal(matchesTermBoundary("This happened in 2023 after 13 votes.", "3"), false);
  assert.equal(matchesTermBoundary("This was his third and 3 term win.", "3"), true);

  assert.equal(matchesTermBoundary("Between 2019 and 2049 some 49 votes changed.", "9"), false);
  assert.equal(matchesTermBoundary("Reports cite 9 bombs dropped.", "9"), true);

  assert.equal(matchesTermBoundary("In 2015 over 150 tokens traded.", "15"), false);
  assert.equal(matchesTermBoundary("There are 15 major networks supported.", "15"), true);

  assert.equal(matchesTermBoundary("Up 21% in 51% of counties.", "1%"), false);
  assert.equal(matchesTermBoundary("Moved 1% yesterday.", "1%"), true);

  assert.equal(matchesTermBoundary("See https://example.com/a-b-c for stats.", "-"), false);
  assert.equal(matchesTermBoundary("SOL changed -4.2% today.", "-"), true);
});

test("matchesTermBoundary preserves Unicode names, explicit wildcards, and currency ranges", () => {
  assert.equal(matchesTermBoundary("France appointed Laurent Nuñez as minister.", "laurent nuñez"), true);
  assert.equal(matchesTermBoundary("Threats of intimidation targeted election workers.", "intimidat*"), true);
  assert.equal(matchesTermBoundary("Price reached $77,500 at close.", "$7*"), true);
  assert.equal(matchesTermBoundary("Inflation held around 0.4% YoY.", "0.*"), true);
  assert.equal(matchesTermBoundary("Inflation was 10.4% YoY.", "0.*"), false);
});

test("C003 regression: 'that' no longer triggers false CLEAN_PASS for 'VETO hat'", () => {
  const rec = {
    id: "C003",
    set: "set_c",
    query: "What image did Trump post alongside his congratulations to Democrats?",
    expected_answer: "An image of a 'VETO' hat.",
    actual_answer: "Trump said that Democrats fought hard and that voters noticed his post.",
    status: "SUCCESS",
  };
  const ev = evaluateResponse(rec);
  assert.equal(ev.taskCompletionStatus, "HARD_FAILURE");
});

test("keyTargets short-token guards (C008 'yes', A005 '3', C030 '9') prevent false matches", () => {
  const c008Res = evaluateResponse({
    id: "C008",
    set: "set_c",
    query: "Did Democrats win governorships in states Trump carried in 2024?",
    expected_answer: "Yes — they flipped Georgia, Iowa, Ohio, Nevada.",
    actual_answer: "Yesterday their eyes were on local races.",
    status: "SUCCESS",
  });
  assert.equal(c008Res.taskCompletionStatus, "HARD_FAILURE");

  const a005Res = evaluateResponse({
    id: "A005",
    set: "set_a",
    expected_answer: "third",
    actual_answer: "Won back in 2023 with 13 endorsements.",
    status: "SUCCESS",
  });
  assert.equal(a005Res.taskCompletionStatus, "HARD_FAILURE");
});

test("isRawEvidenceDump and computeRunMetrics accurately flag raw evidence dumps and safe fallbacks", () => {
  const records = [
    {
      id: "R1",
      actual_answer: "According to The New York Times, President Trump said he would accept the midterm results.",
    },
    {
      id: "R2",
      actual_answer: 'Verified web search evidence for "Elon Musk 2026": Musk spent $474 million.',
    },
    {
      id: "R3",
      actual_answer: "Available records do not contain sufficient verified details to answer all aspects of this inquiry.",
    },
    {
      id: "R4",
      actual_answer: "According to ksla.com, Speaker Mike Johnson stepped back. Verified web search evidence for \"Mike Johnson\": ...",
      latencyWaterfall: { synthesis: { fallbackUsed: "SAFE_EVIDENCE_SYNTHESIS" } },
    },
  ];

  assert.equal(isRawEvidenceDump(records[0]), false);
  assert.equal(isRawEvidenceDump(records[1]), true);
  assert.equal(isRawEvidenceDump(records[2]), true);
  assert.equal(isRawEvidenceDump(records[3]), true);

  const metrics = computeRunMetrics(records);
  assert.equal(metrics.total, 4);
  assert.equal(metrics.rawEvidenceDumpCount, 3);
  assert.equal(metrics.rawEvidenceDumpShare, 0.75);
  assert.equal(metrics.rawEvidenceDumpPct, "75.0%");
});

console.log(`\n📊 ITEM 1 EVALUATOR UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
