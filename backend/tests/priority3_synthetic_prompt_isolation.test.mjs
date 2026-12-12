import test from "node:test";
import assert from "node:assert/strict";
import { buildEvidencePack } from "../services/evidencePackBuilder.js";

test("buildEvidencePack: excludes synthetic stats_and_facts and unlinked fact_checks from spokenEvidenceContext", () => {
  const synthFactSentinel = "SYNTH_SENTINEL_FACT_987654";
  const synthCounterSentinel = "SYNTH_SENTINEL_COUNTER_654321";
  const unlinkedFcSentinel = "UNLINKED_FC_SENTINEL_112233";
  const sourcedSentinel = "Press Information Bureau confirmed 12.4 percent growth in FY24.";

  const pack = buildEvidencePack({
    qdrantResults: [
      {
        text: synthFactSentinel,
        origin: "synthetic",
        corpusOrigin: "synthetic",
        isSynthetic: true,
        sourceName: "Internal Synthetic Corpus",
      },
      {
        text: sourcedSentinel,
        counterArgument: synthCounterSentinel,
        statsAndFacts: synthCounterSentinel,
        sourceName: "Press Information Bureau",
        sourceType: "Government / Official Data",
        sourceUrl: "https://pib.gov.in/PressReleasePage.aspx?PRID=12345",
        authorityScore: 0.95,
        isPrimary: true,
        corpusOrigin: "sourced",
      },
    ],
    webResults: [
      {
        title: "PIB Official Release",
        snippet: sourcedSentinel,
        url: "https://pib.gov.in/PressReleasePage.aspx?PRID=12345",
      },
    ],
    discourseResults: [
      {
        claim: unlinkedFcSentinel,
        argument: "Unlinked synthetic fact check",
        isSynthetic: true,
        origin: "synthetic",
        corpusOrigin: "discourse",
      },
    ],
  });

  assert.equal(pack.spokenEvidenceContext.includes(synthFactSentinel), false);
  assert.equal(pack.spokenEvidenceContext.includes(synthCounterSentinel), false);
  assert.equal(pack.spokenEvidenceContext.includes(unlinkedFcSentinel), false);
  assert.equal(pack.spokenEvidenceContext.includes("[SYNTHETIC / UNVERIFIED]"), false);
  assert.equal(pack.spokenEvidenceContext.includes(sourcedSentinel), true);
});
