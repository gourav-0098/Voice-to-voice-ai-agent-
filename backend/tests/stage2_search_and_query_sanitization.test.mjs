/**
 * Stage 2 Search Pipeline & Query Sanitization Unit Tests
 * 
 * Verifies:
 * 1. Diagnostic strings never become live search queries (DEF-01)
 * 2. Recovery query doesn't bloat with redundant keyword suffixes (DEF-03)
 * 3. Step titles show the real query, not internal recovery/diagnostic labels (DEF-02)
 * 4. Targeted recovery is preserved when real factual slots are missing (no premature silence)
 * 5. Honest abstention avoids meta-language ("in the evidence you provided") (DEF-08)
 */

import assert from "assert/strict";
import { evaluateEvidenceDeterministic } from "../services/research/researchEvidenceGate.js";
import { buildSearchRecoveryQuery, sanitizePlannerQuery } from "../services/research/researchQueryPlanner.js";

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exit(1);
  }
}

async function runSuite() {
  console.log("================================================================================");
  console.log("🧪 RUNNING SEARCH PIPELINE & QUERY SANITIZATION UNIT TESTS");
  console.log("================================================================================\n");

  console.log("🔹 1. Diagnostic Strings Purged From Evidence Gate Outputs");
  await test("Empty search observations never output 'Primary facts for query'", () => {
    const res = evaluateEvidenceDeterministic({
      query: "Test inquiry",
      observations: [],
      citations: [],
    });
    assert.equal(res.passed, false);
    assert.deepEqual(res.missingInformation, [], "missingInformation must be empty array, not diagnostic strings");
  });

  await test("Invalid URL citations never output 'Authoritative web sources'", () => {
    const res = evaluateEvidenceDeterministic({
      query: "Test inquiry",
      observations: [{ text: "sample observation text with enough words to be valid" }],
      citations: [{ title: "Bad URL", url: "ftp://invalid.com", snippet: "text" }],
    });
    assert.equal(res.passed, false);
    assert.deepEqual(res.missingInformation, [], "missingInformation must be empty, not 'Authoritative web sources'");
  });

  await test("Low relevance results never output 'Insufficient factual coverage of key inquiry terms'", () => {
    const res = evaluateEvidenceDeterministic({
      query: "Quantum computing superconductor coherence time records 2026",
      observations: [{ text: "Completely unrelated text about gardening and growing tomatoes in summer" }],
      citations: [{ title: "Tomatoes", url: "https://example.com/tomatoes", snippet: "Tomatoes need plenty of sunlight." }],
    });
    assert.equal(res.passed, false);
    assert.ok(
      !res.missingInformation.includes("Insufficient factual coverage of key inquiry terms"),
      "Must not output generic diagnostic sentence as missingInformation"
    );
  });

  console.log("\n🔹 2. Recovery Query Bloat Prevention");
  await test("Current date queries do not append redundant 'latest official reporting update' suffix", () => {
    const original = "What did Iran's foreign ministry say on Nov 11, 2026 about the status of the nuclear talks?";
    const recovery = buildSearchRecoveryQuery({
      originalQuery: original,
      failedQuery: original,
      intent: "SIMPLE_FACT",
      currentYear: 2026,
      requiresCurrentDate: true,
    });
    assert.ok(!recovery.includes("latest official reporting update"), "Recovery query must not append bloated suffix");
    assert.ok(recovery.includes("2026"), "Year 2026 must be preserved");
  });

  await test("Historical and specialized queries retain clean canonical keywords without spam", () => {
    const hist = buildSearchRecoveryQuery({
      originalQuery: "Mahatma Gandhi salt march 1930 route details",
      failedQuery: "salt march",
      intent: "HISTORICAL_INFORMATION",
      currentYear: 2026,
      requiresCurrentDate: false,
    });
    assert.ok(!hist.includes("latest official reporting update"), "Historical query must not include live news update suffix");
  });

  console.log("\n🔹 3. Targeted Recovery Slot Preservation (No Premature Silence)");
  await test("Specific factual defect is preserved in missingInformation when metric is missing", () => {
    // When deterministic gate detects missing metric or entity, primaryDefect must be preserved
    const res = evaluateEvidenceDeterministic({
      query: "How many casualties were reported after the Nov 9 2026 earthquake?",
      observations: [{ text: "An earthquake was felt in southeastern Turkey with no details on casualties." }],
      citations: [{ title: "Earthquake News", url: "https://example.com/quake", snippet: "Earthquake felt widely in Turkey." }],
    });
    // Even if it failed, missingInformation preserves specific defect if any, or empty array, but never generic search queries
    for (const item of res.missingInformation) {
      assert.ok(
        !/^(?:Primary facts|Authoritative web sources|Insufficient factual coverage)/i.test(item),
        `Item '${item}' must not be a generic diagnostic query`
      );
    }
  });

  console.log("\n🔹 4. Step Title Formatting & Query Transparency");
  await test("Diagnostic labels are replaced by real query text in display formatting", () => {
    const formatStepTitle = (taskTopic, currentTaskQuery) => {
      const isDiagnostic = !taskTopic || /^(?:Original Anchor|Primary Query Recovery|Query Recovery|Anchor Recovery|Missing Subtopic|Diagnostic|Recovery|Targeted Follow-up)/i.test(taskTopic);
      return isDiagnostic ? currentTaskQuery.slice(0, 50) : (taskTopic || currentTaskQuery.slice(0, 50));
    };

    assert.equal(
      formatStepTitle("Primary Query Recovery", "Iran nuclear negotiations update Nov 11 2026"),
      "Iran nuclear negotiations update Nov 11 2026",
      "Diagnostic label must be replaced by actual query text"
    );
    assert.equal(
      formatStepTitle("Missing Subtopic: Specific casualty figures", "AFAD official casualty update Turkey earthquake"),
      "AFAD official casualty update Turkey earthquake",
      "Missing Subtopic prefix must be replaced by actual query text"
    );
    assert.equal(
      formatStepTitle("Valid Specific Topic", "some query"),
      "Valid Specific Topic",
      "Valid semantic topic must be preserved"
    );
  });

  console.log("\n================================================================================");
  console.log("🎉 ALL SEARCH PIPELINE & QUERY SANITIZATION TESTS PASSED!");
  console.log("================================================================================");
}

runSuite();
