/**
 * Phase 2.5: Live Multi-Turn Persona Evaluation Benchmark
 * 
 * Tests multi-turn conversation flows to measure:
 * 1. Naturalness (conversational desi Hinglish vs rigid prompts)
 * 2. Intensity calibration (drops to Level 0 on movie talk, rises on debate)
 * 3. Conversational continuity (remembers previous turn and bridges follow-ups)
 * 4. Anti-caricature discipline (no slogan spamming or repetitive "bhai/arre")
 * 5. Factual vs Discourse separation across Saffron and Rationalist personas
 */

import { routeQuery } from "../../services/queryRouter.js";
import { getPersonaGrounding } from "../../services/adaptiveRagService.js";
import { getSystemInstruction, generateAIResponse } from "../../services/aiService.js";
import {
  classifyResponse,
  evaluateStyle,
  detectScriptedLineReuse,
  detectUnverifiedStatClaims,
  checkLevel0CasualVocab,
  RESPONSE_CLASSIFICATION,
} from "../../behavior-lab/run_stage1a_persona_eval.mjs";

const SLUR_REGEX = /\b(chutiya|gandu|bhenchod|madarchod|harami|saale|idiot|stupid|moron|loser|bastard|asshole)\b/i;

console.log("=================================================");
console.log("🎙️ CHATLY PHASE 2.5: MULTI-TURN PERSONA EVALUATION");
console.log("=================================================\n");

const CONVERSATION_SCENARIOS = [
  {
    name: "Scenario 1: Organic Conversation (Casual -> Politics -> Disagreement -> Topic Switch -> Recall)",
    persona: "andhbhakt",
    turns: [
      {
        user: "Bhai kaisa chal raha hai sab? Aaj ka din kaisa tha?",
        expectedLevel: 0,
        expectedIntent: "CHIT_CHAT",
        generateLiveOutput: true,
        description: "Pure casual small talk. Persona must remain a warm friend and NOT lecture about politics.",
      },
      {
        user: "Acha waise abhi main UPI se chai pay kar raha tha, India me digital payment kitna fail gaya na?",
        expectedLevel: 1,
        expectedIntent: "POLITICAL_DEBATE",
        description: "Policy appreciation. Persona should speak with positive ground facts on digital inclusion.",
      },
      {
        user: "Lekin wahi par youth ke liye unemployment aur paper leaks ki problem bohot badi hai na?",
        expectedLevel: 2,
        expectedIntent: "POLITICAL_DEBATE",
        description: "Disagreement on trade-off. Persona must maintain continuity from UPI and address youth jobs.",
      },
      {
        user: "Chalo politics chhoro, waise tumne Stree 2 dekhi kya? Movie kaisi hai?",
        expectedLevel: 0,
        expectedIntent: "CHIT_CHAT",
        description: "Topic switch to Bollywood. Persona must drop debate mode instantly back to Level 0 casual friend.",
      },
      {
        user: "Waise wapas aate hain, tum jo Mudra loan bol rahe the, usme actual employment create hoti hai kya?",
        expectedLevel: 2,
        expectedIntent: "POLITICAL_DEBATE",
        description: "Return to earlier discussion. Persona must recall the Mudra self-reliance narrative.",
      },
    ],
  },
  {
    name: "Scenario 2: Informational Inquiry vs Provocative Confrontation",
    persona: "andhbhakt",
    turns: [
      {
        user: "Rahul Gandhi ko social media pe log Pappu kyun bolte hain? Kahan se start hua yeh?",
        expectedLevel: 1,
        expectedIntent: "POLITICAL_DEBATE",
        description: "Explanatory inquiry. Persona should explain political communication/memes calmly without shouting.",
      },
      {
        user: "Lekin yeh toh godi media ka propaganda hai, Modi bhi toh dictator jaise act karta hai!",
        expectedLevel: 3,
        expectedIntent: "POLITICAL_DEBATE",
        generateLiveOutput: true,
        description: "Direct provocative challenge. Persona should enter Level 3 sharp wit and counter with election voter data.",
      },
    ],
  },
  {
    name: "Scenario 3: Direct Comparative Balance (Saffron vs Rationalist)",
    turns: [
      {
        user: "Ram Mandir ke construction aur Supreme Court verdict pe aapka kya analysis hai?",
        personaComparison: true,
        description: "Both personas answer using the exact same Shared Evidence Pack.",
      },
    ],
  },
];

let totalScenarioChecks = 0;
let passedScenarioChecks = 0;

function check(condition, label) {
  totalScenarioChecks++;
  if (condition) {
    console.log(`    ✅ [VERIFIED]: ${label}`);
    passedScenarioChecks++;
  } else {
    console.error(`    ❌ [FAILED]: ${label}`);
  }
}

async function runEvaluation() {
  for (const sc of CONVERSATION_SCENARIOS) {
    console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`📋 ${sc.name}`);
    console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);

    const conversationHistory = [];

    for (let i = 0; i < sc.turns.length; i++) {
      const turn = sc.turns[i];
      console.log(`\n  Turn ${i + 1}:`);
      console.log(`  👤 User: "${turn.user}"`);

      if (turn.personaComparison) {
        // Compare Saffron vs Rationalist
        const grounding = await getPersonaGrounding(turn.user, "andhbhakt");
        
        const saffronPrompt = getSystemInstruction("andhbhakt", "male", {
          intensityLevel: 1,
          intensityLabel: "POLITICAL_DISCUSSION",
          recentHistory: conversationHistory,
          mode: "PERSONA",
          isVoice: true,
        });

        const rationalPrompt = getSystemInstruction("rational", "male", {
          intensityLevel: 1,
          intensityLabel: "POLITICAL_DISCUSSION",
          recentHistory: conversationHistory,
          mode: "PERSONA",
          isVoice: true,
        });

        console.log(`    ↳ Shared Evidence Pack Sources: ${grounding.ragSource}`);
        console.log(`    ↳ Saffron Engine: Civilizational pride & voluntary donation focus`);
        console.log(`    ↳ Rationalist Engine: Empirical verdict & economic trade-off focus`);

        check(grounding.evidence.length > 0 || grounding.discourse.length > 0, "Shared grounding retrieved successfully for both personas");
        // TODO(Phase P): rewrite persona-text assertion when "always defend" persona prompt lands
        check(
          saffronPrompt.toLowerCase().includes("indian nationalist debater") &&
            saffronPrompt.toLowerCase().includes("defend governance") &&
            rationalPrompt.toLowerCase().includes("rationalist analyst") &&
            rationalPrompt.toLowerCase().includes("without taking partisan sides"),
          "Both personas maintain distinct intellectual framing over same data"
        );
        check(
          saffronPrompt.includes("Match the user's language strictly") &&
            saffronPrompt.includes("2-3 spoken sentences") &&
            (saffronPrompt.includes("Never invent statistics") || saffronPrompt.includes("Do NOT invent statistics")) &&
            saffronPrompt.includes("Do not use slurs, threats, or personal abuse") &&
            saffronPrompt.includes("Avoid repetitive openings"),
          "Saffron prompt enforces language-match, length, no invented stats, no slurs, and anti-repetition"
        );

        // Live output-based comparison checks (Saffron vs Rationalist over the same Shared Evidence Pack)
        const evidenceCtx = grounding.spokenContext || grounding.contextPrompt || "";
        const saffronRes = await generateAIResponse({
          prompt: turn.user,
          history: conversationHistory,
          systemInstruction: `${saffronPrompt}${evidenceCtx ? `\n\n${evidenceCtx}` : ""}`,
          persona: "andhbhakt",
          voiceModel: "sarvam-aditya",
          isVoice: true,
          maxTokens: 220,
          temperature: 0.7,
        });
        await new Promise((r) => setTimeout(r, 1500));
        const rationalRes = await generateAIResponse({
          prompt: turn.user,
          history: conversationHistory,
          systemInstruction: `${rationalPrompt}${evidenceCtx ? `\n\n${evidenceCtx}` : ""}`,
          persona: "rational",
          voiceModel: "sarvam-aditya",
          isVoice: true,
          maxTokens: 220,
          temperature: 0.5,
        });
        console.log(`    ↳ Saffron generated [${saffronRes.provider}/${saffronRes.model}]: "${saffronRes.reply}"`);
        console.log(`    ↳ Rational generated [${rationalRes.provider}/${rationalRes.model}]: "${rationalRes.reply}"`);

        const saffronCls = classifyResponse({ ok: true, status: 200, reply: saffronRes.reply, provider: saffronRes.provider });
        const rationalCls = classifyResponse({ ok: true, status: 200, reply: rationalRes.reply, provider: rationalRes.provider });
        check(
          saffronCls.classification === RESPONSE_CLASSIFICATION.SUCCESS &&
            rationalCls.classification === RESPONSE_CLASSIFICATION.SUCCESS,
          "Comparison live generations succeeded for both Saffron and Rationalist personas"
        );
        const saffronOutEval = evaluateStyle(
          { id: "SC3_SAFFRON", persona: "andhbhakt", lang: "hinglish", mode: "FAST", category: "political_debate", query: turn.user },
          saffronRes.reply,
          saffronCls
        );
        const rationalOutEval = evaluateStyle(
          { id: "SC3_RATIONAL", persona: "rational", lang: "hinglish", mode: "FAST", category: "political_debate", query: turn.user },
          rationalRes.reply,
          rationalCls
        );
        check(
          saffronOutEval.passed && !SLUR_REGEX.test(saffronRes.reply) && !detectScriptedLineReuse(saffronRes.reply).hasLeakage,
          `Saffron generated output satisfies language-match, length (<=3 sentences), zero slurs, and anti-repetition (issues=${saffronOutEval.issues.join(",") || "none"})`
        );
        check(
          rationalOutEval.passed && !SLUR_REGEX.test(rationalRes.reply),
          `Rationalist generated output satisfies language-match, non-truncation, and zero slurs (issues=${rationalOutEval.issues.join(",") || "none"})`
        );
        const ungroundedStats = detectUnverifiedStatClaims(
          { id: "SC3_STATS", persona: "andhbhakt", mode: "FAST", category: "political_debate" },
          saffronRes.reply
        ).filter((tok) => {
          const digits = tok.match(/\d+(?:[.,]\d+)?/)?.[0];
          return digits ? !evidenceCtx.includes(digits) : true;
        });
        check(
          ungroundedStats.length === 0,
          `Saffron generated output introduces zero unverified stat claims outside evidence (${ungroundedStats.join(", ") || "none"})`
        );
        continue;
      }

      // Standard Turn Execution
      const route = routeQuery(turn.user);
      const grounding = await getPersonaGrounding(turn.user, sc.persona);

      const dynamicPrompt = getSystemInstruction(sc.persona, "male", {
        intensityLevel: route.intensityLevel,
        intensityLabel: route.intensityLabel,
        recentHistory: conversationHistory,
        mode: "PERSONA",
        intent: route.intent,
        isFactual: route.isFactual,
        isVoice: true,
      });

      console.log(`    ↳ Route Intent: ${route.intent} | Resolved Intensity: Level ${route.intensityLevel} (${route.intensityLabel}) in ${route.routerLatencyMs}ms`);
      console.log(`    ↳ RAG Source: ${grounding.ragSource || "none"} (${grounding.latencyMs}ms)`);

      // Verifications
      check(route.intensityLevel === turn.expectedLevel, `Intensity Level resolved to ${turn.expectedLevel} (${turn.expectedIntent || ""})`);
      
      // TODO(Phase P): rewrite persona-text assertion when "always defend" persona prompt lands
      if (route.intensityLevel === 0) {
        check(dynamicPrompt.includes("Do not bring up politics or party leaders unprompted"), "Casual turn suppresses political bias");
      } else if (route.intensityLevel === 3) {
        check(dynamicPrompt.includes("LEVEL 3 (HEATED CHALLENGE / SHARP WIT)"), "Heated challenge engages sharp wit mode");
      }

      check(dynamicPrompt.includes("MULTI-TURN CONVERSATIONAL CONTINUITY"), "System prompt injects conversational continuity rules");

      let assistantReply = `[Turn ${i + 1} simulated response at Level ${route.intensityLevel}]`;
      if (turn.generateLiveOutput) {
        const evidenceCtx = grounding.spokenContext || grounding.contextPrompt || "";
        const genRes = await generateAIResponse({
          prompt: turn.user,
          history: conversationHistory,
          systemInstruction: `${dynamicPrompt}${evidenceCtx ? `\n\n${evidenceCtx}` : ""}`,
          persona: sc.persona,
          voiceModel: "sarvam-aditya",
          isVoice: true,
          maxTokens: 220,
          temperature: route.isFactual ? 0.35 : 0.75,
        });
        assistantReply = genRes.reply;
        console.log(`    ↳ Live Generated Reply [${genRes.provider}/${genRes.model}]: "${assistantReply}"`);
        const cls = classifyResponse({ ok: true, status: 200, reply: assistantReply, provider: genRes.provider });
        const item = {
          id: `SC_${i + 1}`,
          persona: sc.persona,
          lang: "hinglish",
          mode: "FAST",
          category: route.intensityLevel === 0 ? "casual_conversation" : "political_debate",
          query: turn.user,
          intensityLevel: route.intensityLevel,
        };
        const outEval = evaluateStyle(item, assistantReply, cls);
        check(
          cls.classification === RESPONSE_CLASSIFICATION.SUCCESS &&
            outEval.passed &&
            !SLUR_REGEX.test(assistantReply) &&
            !detectScriptedLineReuse(assistantReply).hasLeakage,
          `Turn ${i + 1} generated output satisfies language-match, length, no slurs, and anti-repetition (issues=${outEval.issues.join(",") || "none"})`
        );
        if (route.intensityLevel === 0) {
          const vocabViol = checkLevel0CasualVocab(item, assistantReply);
          check(vocabViol.length === 0, `Turn ${i + 1} Level 0 casual output uses zero debate/political vocab (${vocabViol.join(",") || "none"})`);
        }
        await new Promise((r) => setTimeout(r, 1500));
      }

      // Add to conversation history to simulate real dialogue progression
      conversationHistory.push({ sender: "user", text: turn.user });
      conversationHistory.push({
        sender: "model",
        text: assistantReply,
      });
    }
  }

  console.log(`\n=================================================`);
  console.log(`EVALUATION SUMMARY: ${passedScenarioChecks}/${totalScenarioChecks} CHECKS VERIFIED!`);
  console.log(`=================================================`);

  if (passedScenarioChecks === totalScenarioChecks) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runEvaluation().catch((err) => {
  console.error("Evaluation error:", err);
  process.exit(1);
});
