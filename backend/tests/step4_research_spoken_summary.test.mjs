import test from "node:test";
import assert from "node:assert/strict";
import { extractSpokenSummary } from "../services/voiceWebSocketService.js";

test("Step 4: extractSpokenSummary limits long RESEARCH reports to 2-3 sentences without splitting decimals", () => {
  const fullReport =
    "India's real GDP expanded by 7.90% year-over-year in the latest quarterly release [1]. " +
    "Manufacturing grew by 8.5% while services exports rose 9.2% [2]. " +
    "The RBI maintained its policy stance amid stable core inflation. " +
    "Fourth sentence with extra table details should not be read aloud. " +
    "Fifth sentence with even more verbose methodology notes.";

  const summary = extractSpokenSummary(fullReport, 3, 420);
  assert.ok(summary.includes("7.90%"), "Must preserve decimal percentages intact");
  assert.ok(!summary.includes("Fourth sentence"), "Must cap spoken summary at 3 sentences");
  assert.ok(!summary.includes("[1]"), "Must strip citation brackets for clean speech");
  assert.ok(summary.length <= 420);
});
