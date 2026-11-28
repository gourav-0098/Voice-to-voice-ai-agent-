/**
 * Phase C Cleanup Unit Tests:
 * - C3: Per-key Gemini model access tracking & startup matrix probe
 */

import assert from "node:assert/strict";
import { geminiKeyManager } from "../services/geminiKeyManager.js";
import { GEMINI_CANDIDATE_MODELS, getThinkingConfigForModel } from "../services/aiService.js";

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log("🧪 RUNNING PHASE C UNIT TESTS (C3)\n");

await test("getSupportedModelsForKey filters out models marked unsupported for a specific key", () => {
  const fakeKey1 = "test-slot-1";
  const fakeKey2 = "test-slot-2";
  geminiKeyManager.markModelUnsupported(fakeKey2, "gemini-2.5-flash");

  const list1 = geminiKeyManager.getSupportedModelsForKey(fakeKey1, GEMINI_CANDIDATE_MODELS);
  const list2 = geminiKeyManager.getSupportedModelsForKey(fakeKey2, GEMINI_CANDIDATE_MODELS);

  assert.ok(list1.includes("gemini-2.5-flash"), "Key 1 should keep gemini-2.5-flash");
  assert.ok(!list2.includes("gemini-2.5-flash"), "Key 2 should exclude gemini-2.5-flash after 404");
});

await test("probeModelKeyMatrix probes real keys at startup without throwing or printing keys", async () => {
  const matrix = await geminiKeyManager.probeModelKeyMatrix(GEMINI_CANDIDATE_MODELS);
  assert.ok(Array.isArray(matrix) && matrix.length >= 1, "Matrix should contain at least 1 key slot");
  for (const entry of matrix) {
    assert.ok(typeof entry.slot === "number");
    assert.ok(Array.isArray(entry.supported));
    assert.ok(Array.isArray(entry.unsupported));
  }
});

await test("getThinkingConfigForModel returns thinkingBudget:0 for supported models and thinkingLevel:MINIMAL for flash-lite models", () => {
  assert.deepEqual(getThinkingConfigForModel("gemini-3.1-flash-lite", 220), { thinkingBudget: 0 });
  assert.deepEqual(getThinkingConfigForModel("gemini-2.5-flash", 220), { thinkingBudget: 0 });
  assert.deepEqual(getThinkingConfigForModel("gemini-3.5-flash-lite", 220), { thinkingLevel: "MINIMAL" });
  assert.deepEqual(getThinkingConfigForModel("gemini-flash-lite-latest", 220), { thinkingLevel: "MINIMAL" });
  assert.equal(getThinkingConfigForModel("gemini-2.5-flash", 1000), undefined);
});

console.log(`\n📊 PHASE C (C3) UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
