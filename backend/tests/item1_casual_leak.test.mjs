/**
 * Item 1 Unit Tests: Casual-turn leak fix
 * - Asserts assembled system prompt for casual PERSONA turns omits [EVIDENCE & EPISTEMIC DISCIPLINE RULES]
 * - Asserts andhbhakt Level 0 casual turns omit political framing, "ground metrics", and "WhatsApp University"
 * - Asserts RESEARCH / factual turns still retain [EVIDENCE & EPISTEMIC DISCIPLINE RULES]
 */

import assert from "node:assert/strict";
import { getSystemInstruction } from "../services/aiService.js";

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

console.log("🧪 RUNNING ITEM 1 CASUAL-TURN LEAK UNIT TESTS\n");

const casualPrompts = [
  { persona: "andhbhakt", level: 0, intent: "CHIT_CHAT", text: "Hey buddy, how is your day going?" },
  { persona: "andhbhakt", level: 0, intent: "CHIT_CHAT", text: "Arre bhai kya haal hai, aaj ka plan kya hai?" },
  { persona: "conversational", level: 0, intent: "GENERAL_KNOWLEDGE", text: "I just had a great cup of masala chai." },
  { persona: "andhbhakt", level: 0, intent: "GENERAL_KNOWLEDGE", text: "Bhai tu toh WhatsApp university ka topper lagta hai!" },
  { persona: "conversational", level: 0, intent: "CHIT_CHAT", text: "Mujhe aaj shaam ke liye koi acchi movie suggest karo." },
];

test("Casual PERSONA turns omit [EVIDENCE & EPISTEMIC DISCIPLINE RULES] and hedging phrases", () => {
  for (const c of casualPrompts) {
    const prompt = getSystemInstruction(c.persona, "sarvam-aditya", {
      mode: "PERSONA",
      intent: c.intent,
      isFactual: false,
      intensityLevel: c.level,
      isVoice: true,
    });
    assert.ok(!prompt.includes("[EVIDENCE & EPISTEMIC DISCIPLINE RULES]"), `${c.persona} casual turn must omit evidence discipline block`);
    assert.ok(!prompt.includes("official verification inconclusive"), `${c.persona} casual turn must omit inconclusive-verification hedging`);
  }
});

test("andhbhakt Level 0 casual PERSONA turns omit political framing and WhatsApp University examples", () => {
  const prompt = getSystemInstruction("andhbhakt", "sarvam-aditya", {
    mode: "PERSONA",
    intent: "CHIT_CHAT",
    isFactual: false,
    intensityLevel: 0,
    intensityLabel: "CASUAL_FRIEND",
    isVoice: true,
  });
  assert.ok(prompt.includes("LEVEL 0 (CASUAL FRIEND)"), "Level 0 must include casual friend controller");
  assert.ok(!prompt.includes("BJP government"), "Level 0 casual turn must omit BJP government framing");
  assert.ok(!prompt.includes("POLITICAL DISCUSSION"), "Level 0 casual turn must omit POLITICAL DISCUSSION block");
  assert.ok(!prompt.includes("WhatsApp"), "Level 0 casual turn must omit WhatsApp example");
  assert.ok(!prompt.includes("Ground pe log"), "Level 0 casual turn must omit 'Ground pe log' framing");
});

test("RESEARCH mode and factual PERSONA turns still retain [EVIDENCE & EPISTEMIC DISCIPLINE RULES]", () => {
  const researchPrompt = getSystemInstruction("conversational", "aura-asteria-en", {
    mode: "RESEARCH",
    isFactual: false,
    isVoice: true,
  });
  assert.ok(researchPrompt.includes("[EVIDENCE & EPISTEMIC DISCIPLINE RULES]"));

  const factualPersonaPrompt = getSystemInstruction("andhbhakt", "aura-asteria-en", {
    mode: "PERSONA",
    isFactual: true,
    intensityLevel: 1,
    isVoice: true,
  });
  assert.ok(factualPersonaPrompt.includes("[EVIDENCE & EPISTEMIC DISCIPLINE RULES]"));
});

console.log(`\n📊 ITEM 1 UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
