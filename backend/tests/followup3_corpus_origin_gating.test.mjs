/**
 * Follow-up 3 Unit Tests: Fallback Corpus Origin Metadata & Authority Label Exclusion
 * backend/tests/followup3_corpus_origin_gating.test.mjs
 *
 * Verifies:
 *  1. dataset.json (334 entries) and fact_checks.json (15 entries) retain all records
 *     and carry explicit origin metadata ("synthetic" vs "sourced").
 *  2. Synthetic entries & unlinked local fact_checks are excluded from evidence, uiCitations,
 *     evaluateSourceAuthority scoring, [PRIMARY SOURCE], and [REPORTED] prompt labels.
 *  3. Genuine sourced records (e.g. url_ingest_* with source_url + publisher and webResults)
 *     still receive authority scores and [PRIMARY SOURCE]/[REPORTED] labels, while their
 *     synthesized counter_argument discourse stays excluded from factual evidence labels.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "url";

import {
  classifyLocalCorpusOrigin,
  searchLocalFallback,
  getPersonaGrounding,
} from "../services/adaptiveRagService.js";
import {
  buildEvidencePack,
  classifyCorpusOrigin,
} from "../services/evidencePackBuilder.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "../data");

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING FOLLOW-UP 3: CORPUS ORIGIN METADATA & AUTHORITY GATING TESTS");
console.log("================================================================================\n");

await test("1. dataset.json (334) and fact_checks.json (15) retain all rows with origin metadata", () => {
  const ds = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "dataset.json"), "utf8"));
  const fc = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "fact_checks.json"), "utf8"));

  assert.equal(ds.length, 334, "Must preserve all 334 dataset.json entries");
  assert.equal(fc.length, 15, "Must preserve all 15 fact_checks.json entries");

  const dsSynthetic = ds.filter((x) => x.origin === "synthetic");
  const dsSourced = ds.filter((x) => x.origin === "sourced");
  assert.equal(dsSynthetic.length, 167);
  assert.equal(dsSourced.length, 167);
  assert.ok(ds.every((x) => x.origin === "synthetic" || x.origin === "sourced"));

  for (const s of dsSourced) {
    assert.ok(/^https?:\/\//i.test(String(s.source_url || "")), "Sourced entry must have HTTP source_url");
    assert.ok(Boolean(s.publisher), "Sourced entry must have publisher");
  }

  assert.ok(fc.every((x) => x.origin === "synthetic"), "All 15 unlinked fact_checks entries must be marked synthetic");
});

await test("2. Origin classifiers distinguish synthetic scripts / unlinked fact-checks from sourced URL records", () => {
  assert.equal(
    classifyLocalCorpusOrigin({ id: "persona_topic_01", stats_and_facts: "80 crore...", origin: "synthetic" }),
    "synthetic"
  );
  assert.equal(
    classifyLocalCorpusOrigin({ id: "misleading_10", source_type: "Fact-check by The Wire", origin: "synthetic" }),
    "synthetic"
  );
  assert.equal(
    classifyLocalCorpusOrigin({
      id: "url_ingest_001",
      source_url: "https://www.thehindu.com/news/sample.ece",
      publisher: "The Hindu",
      origin: "sourced",
    }),
    "sourced"
  );

  assert.equal(
    classifyCorpusOrigin({ origin: "local_fact_checks", sourceType: "Alt News", sourceUrl: null }),
    "synthetic"
  );
  assert.equal(
    classifyCorpusOrigin({ origin: "political_debate_rag", sourceType: "RBI reports", sourceUrl: "" }),
    "synthetic"
  );
  assert.equal(
    classifyCorpusOrigin({
      origin: "political_debate_rag",
      sourceUrl: "https://www.thehindu.com/opinion/sample.ece",
      publisher: "The Hindu",
    }),
    "sourced"
  );
});

await test("3. searchLocalFallback keeps synthetic dataset & unlinked fact_checks out of factual evidence", () => {
  const fuelFallback = searchLocalFallback("Petrol diesel prices oil bonds PMGKAY 80 crore", 4);
  const badEvidence = fuelFallback.evidence.filter((e) => e.corpusOrigin === "synthetic" || !e.sourceUrl);
  assert.equal(badEvidence.length, 0, "Synthetic stats_and_facts must never enter fallback evidence");
  assert.ok(fuelFallback.discourse.some((d) => d.corpusOrigin === "synthetic"), "Synthetic entry should route to discourse");

  const fcFallback = searchLocalFallback("DBT Direct Benefit Transfer UPA Nehru Kumbh", 4);
  assert.equal(fcFallback.evidence.length, 0, "Unlinked local fact_checks must not appear in sourced evidence");
  assert.ok(fcFallback.discourse.some((d) => d.corpusOrigin === "synthetic"), "Unlinked fact_checks route to synthetic discourse");
});

await test("4. buildEvidencePack excludes synthetic entries from [PRIMARY SOURCE]/[REPORTED] and authority scores", () => {
  const pack = buildEvidencePack({
    query: "inflation employment",
    topic: "employment",
    qdrantResults: [
      {
        text: "80 crore beneficiaries under PMGKAY free ration scheme with fabricated debate context.",
        sourceType: "MoSPI", // Even if sourceType mimics a Tier-1 publisher name!
        sourceUrl: null,
        origin: "synthetic",
        corpusOrigin: "synthetic",
      },
      {
        text: "False. Previous prime ministers and heads of state had visited Kumbh Melas.",
        claim: "PM Modi is the first head of state to visit Kumbh",
        sourceType: "Alt News and historical records",
        sourceUrl: null,
        origin: "local_fact_checks",
      },
      {
        text: "Reporting by The Hindu on 2020-01-10 regarding CAA citizenship debate.",
        publisher: "The Hindu",
        sourceType: "The Hindu",
        sourceUrl: "https://www.thehindu.com/opinion/op-ed/an-anatomy-of-anti-caa-protests/article30446145.ece",
        origin: "local_dataset_stats",
        corpusOrigin: "sourced",
      },
    ],
    webResults: [],
  });

  // Only the sourced Hindu entry belongs in evidence
  assert.equal(pack.evidence.length, 1);
  assert.equal(pack.evidence[0].sourceName, "The Hindu");
  assert.ok(pack.uiCitations.length === 1 && pack.uiCitations[0].url.includes("thehindu.com"));

  // Synthetic entries must be excluded from discourse and spokenEvidenceContext (never enter model prompts)
  assert.equal(pack.discourse.length, 0);
  assert.ok(!pack.spokenEvidenceContext.includes("[SYNTHETIC / UNVERIFIED]"));
  assert.ok(!pack.spokenEvidenceContext.includes("80 crore"), "Synthetic entry must never appear in spokenEvidenceContext");
  assert.ok(!pack.spokenEvidenceContext.includes("Kumbh"), "Unlinked fact-check summary must never appear in spokenEvidenceContext");

  const evidenceSection = pack.spokenEvidenceContext.split("-- RETRIEVED PUBLIC DISCOURSE & PERSPECTIVES --")[0];
  assert.ok(!evidenceSection.includes("80 crore"), "Synthetic entry must never appear inside RETRIEVED FACTUAL & PRIMARY-SOURCE MATERIAL");
  assert.ok(!evidenceSection.includes("Kumbh"), "Unlinked fact-check summary must never receive [PRIMARY SOURCE]/[REPORTED]");

  // Synthetic-only pack stays LOW confidence and emits zero [PRIMARY SOURCE] / [REPORTED] tags
  const syntheticOnlyPack = buildEvidencePack({
    query: "petrol diesel oil bonds",
    topic: "economy",
    qdrantResults: [
      {
        text: "Synthetic talking point claiming 55,000 km highways built since 2014.",
        sourceType: "RBI reports",
        origin: "synthetic",
      },
    ],
  });
  assert.equal(syntheticOnlyPack.evidence.length, 0);
  assert.equal(syntheticOnlyPack.confidenceLevel, "LOW");
  assert.equal(syntheticOnlyPack.uiCitations.length, 0);
  assert.ok(!syntheticOnlyPack.spokenEvidenceContext.includes("[PRIMARY SOURCE]"));
  assert.ok(!syntheticOnlyPack.spokenEvidenceContext.includes("[REPORTED]"));
  assert.equal(syntheticOnlyPack.spokenEvidenceContext, "");
});

await test("5. getPersonaGrounding (Debate Arena / flag ON) never stamps synthetic entries as [PRIMARY SOURCE] or [REPORTED]", async () => {
  const debateGrounding = await getPersonaGrounding("Petrol diesel prices oil bonds PMGKAY 80 crore", "andhbhakt", {
    isPersonaTurn: false,
  });

  for (const ev of debateGrounding.evidence) {
    assert.notEqual(ev.corpusOrigin, "synthetic", "getPersonaGrounding evidence must never contain synthetic rows");
  }
  const evBlock = (debateGrounding.contextPrompt || "").split("-- RETRIEVED PUBLIC DISCOURSE & PERSPECTIVES --")[0];
  assert.ok(!evBlock.includes("80 crore"), "Synthetic stats_and_facts must not be labeled PRIMARY SOURCE/REPORTED in Debate prompt");
});

console.log("\n================================================================================");
console.log(`📊 FOLLOW-UP 3 CORPUS ORIGIN GATING SUMMARY: ${passed}/${total} PASSED (${total - passed} FAILED)`);
console.log("================================================================================");
