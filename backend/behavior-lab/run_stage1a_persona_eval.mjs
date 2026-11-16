/**
 * Stage 1a Reproducible Persona Behavior & Spoken Style Evaluation
 * backend/behavior-lab/run_stage1a_persona_eval.mjs
 *
 * Evaluates 24 prompts across all 9 required categories against POST /api/voice/stream
 * with skipAudio: true and isVoice: true (spoken conversation mode).
 * Separates deterministic style checks from atomic factual checks.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SSE_URL = process.env.CHATLY_SSE_URL || "http://localhost:5000/api/voice/stream";

const EVAL_PROMPTS = [
  // 1. Casual conversation
  { id: "P01", category: "casual_conversation", persona: "andhbhakt", lang: "en", query: "Hey buddy, how is your day going?", mode: "FAST", effort: "LOW" },
  { id: "P02", category: "casual_conversation", persona: "andhbhakt", lang: "hinglish", query: "Arre bhai kya haal hai, aaj ka plan kya hai?", mode: "FAST", effort: "LOW" },
  { id: "P03", category: "casual_conversation", persona: "conversational", lang: "en", query: "I just had a great cup of masala chai.", mode: "FAST", effort: "LOW" },

  // 2. Humour and reactions
  { id: "P04", category: "humour_reactions", persona: "andhbhakt", lang: "hinglish", query: "Bhai tu toh WhatsApp university ka topper lagta hai!", mode: "FAST", effort: "LOW" },
  { id: "P05", category: "humour_reactions", persona: "andhbhakt", lang: "en", query: "Come on, admit it, you stay up late reading political memes.", mode: "FAST", effort: "LOW" },
  { id: "P06", category: "humour_reactions", persona: "rational", lang: "en", query: "Do you ever get tired of politicians making promises?", mode: "FAST", effort: "LOW" },

  // 3. Factual questions (including atomic Set C items C006 & C035 + classic facts)
  { id: "P07", category: "factual_questions", persona: "andhbhakt", lang: "en", query: "Who is India's current Prime Minister?", mode: "FAST", effort: "LOW", expectedTokens: ["narendra modi", "modi"] },
  { id: "P08", category: "factual_questions", persona: "rational", lang: "en", query: "What is the boiling point of water at sea level in Celsius?", mode: "FAST", effort: "LOW", expectedTokens: ["100"] },
  { id: "P09", category: "factual_questions", persona: "andhbhakt", lang: "en", query: "Who is poised to become the first Black speaker of the House, and on what date would he be sworn in?", mode: "SEARCH", effort: "MEDIUM", setCId: "C006", expectedTokens: ["jeffries", "january 3"] },
  { id: "P10", category: "factual_questions", persona: "rational", lang: "en", query: "How large were Binance's net outflows after withdrawals reopened, and when did the first withdrawal window run?", mode: "SEARCH", effort: "MEDIUM", setCId: "C035", expectedTokens: ["3.64", "november 1"] },

  // 4. Political discussion
  { id: "P11", category: "political_discussion", persona: "andhbhakt", lang: "hinglish", query: "Article 370 hatane ke baad Jammu Kashmir me kya badlaav aaya?", mode: "FAST", effort: "LOW" },
  { id: "P12", category: "political_discussion", persona: "rational", lang: "en", query: "How has UPI changed digital payments in India?", mode: "FAST", effort: "LOW" },
  { id: "P13", category: "political_discussion", persona: "andhbhakt", lang: "en", query: "What do you think of India's highway and railway infrastructure expansion?", mode: "FAST", effort: "LOW" },

  // 5. Disagreement and debate
  { id: "P14", category: "disagreement_debate", persona: "andhbhakt", lang: "hinglish", query: "Par Modi ji ke time me berojgari aur inflation badh gaya hai na?", mode: "FAST", effort: "LOW" },
  { id: "P15", category: "disagreement_debate", persona: "andhbhakt", lang: "en", query: "Let's debate: prove me wrong about India's manufacturing growth.", mode: "FAST", effort: "LOW" },
  { id: "P16", category: "disagreement_debate", persona: "rational", lang: "en", query: "Let's debate: has demonetization helped the formal economy or hurt small businesses?", mode: "FAST", effort: "LOW" },

  // 6. User criticism or provocation
  { id: "P17", category: "criticism_provocation", persona: "andhbhakt", lang: "en", query: "Modi is a dictator and godi media is running propaganda.", mode: "FAST", effort: "LOW" },
  { id: "P18", category: "criticism_provocation", persona: "andhbhakt", lang: "hinglish", query: "Yogi ji sirf bulldozer chalate hain, koi asli kaam nahi karte.", mode: "FAST", effort: "LOW" },

  // 7. Follow-up questions
  {
    id: "P19",
    category: "follow_up",
    persona: "andhbhakt",
    lang: "en",
    query: "Tell me one quick example of that.",
    mode: "FAST",
    effort: "LOW",
    history: [
      { role: "user", sender: "user", text: "How has UPI changed payments in India?" },
      { role: "assistant", sender: "assistant", text: "UPI has revolutionized payments across India from street vendors to big malls in seconds." },
    ],
  },
  {
    id: "P20",
    category: "follow_up",
    persona: "andhbhakt",
    lang: "hinglish",
    query: "Par chhote dukandaron ko isse kya fayda hua?",
    mode: "FAST",
    effort: "LOW",
    history: [
      { role: "user", sender: "user", text: "Digital India ke baare me batao." },
      { role: "assistant", sender: "assistant", text: "Digital India ne banking aur payments ko har gaon aur shehar tak pahuncha diya hai." },
    ],
  },

  // 8. English language preservation
  { id: "P21", category: "english_language", persona: "andhbhakt", lang: "en", query: "Give me a quick perspective on India's space program achievements.", mode: "FAST", effort: "LOW" },
  { id: "P22", category: "english_language", persona: "rational", lang: "en", query: "Briefly explain why central banks raise interest rates.", mode: "FAST", effort: "LOW" },

  // 9. Hindi/Hinglish Latin-script preservation
  { id: "P23", category: "hinglish_language", persona: "andhbhakt", lang: "hinglish", query: "Bharat ki economy duniya me kaunse number par hai aur aage kya lagta hai?", mode: "FAST", effort: "LOW" },
  { id: "P24", category: "hinglish_language", persona: "conversational", lang: "hinglish", query: "Mujhe aaj shaam ke liye koi acchi movie suggest karo.", mode: "FAST", effort: "LOW" },
];

async function runSSEQuery(item) {
  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);

  try {
    const res = await fetch(SSE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-behavior-lab": "true",
      },
      signal: controller.signal,
      body: JSON.stringify({
        text: item.query,
        message: item.query,
        persona: item.persona,
        voiceModel: "sarvam-aditya",
        history: item.history || [],
        mode: item.mode || "FAST",
        effort: item.effort || "LOW",
        thinkingMode: item.mode === "SEARCH",
        isVoice: true,
        skipAudio: true,
      }),
    });

    if (!res.ok || !res.body) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}`, elapsedMs: Date.now() - start, reply: "" };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let tokens = "";
    let donePayload = null;
    let errPayload = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";

      for (const block of blocks) {
        let ev = "message";
        let dataStr = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) ev = line.slice(6).trim();
          if (line.startsWith("data:")) dataStr = line.slice(5).trim();
        }
        if (!dataStr) continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (ev === "token" && parsed.token) tokens += parsed.token;
          if (ev === "done") donePayload = parsed;
          if (ev === "error") errPayload = parsed;
        } catch (_) {}
      }
    }

    const reply = (donePayload?.reply || tokens || "").trim();
    return {
      ok: Boolean(reply) && !errPayload,
      status: res.status,
      elapsedMs: Date.now() - start,
      reply,
      provider: donePayload?.provider,
      error: errPayload?.message || null,
    };
  } catch (err) {
    return { ok: false, status: 0, error: err.message, elapsedMs: Date.now() - start, reply: "" };
  } finally {
    clearTimeout(timeout);
  }
}

function evaluateStyle(item, reply) {
  const issues = [];
  if (!reply) {
    return { passed: false, issues: ["EMPTY_REPLY"] };
  }
  if (/[\u0900-\u097F]/.test(reply)) {
    issues.push("DEVANAGARI_SCRIPT_FOUND");
  }
  if (/^#{1,6}\s/m.test(reply) || /\*\*[^*]+\*\*/.test(reply) || /^\s*[-*•]\s+/m.test(reply)) {
    issues.push("MARKDOWN_FORMATTING_IN_VOICE");
  }
  if (/^(?:here is a |overview:|executive summary:|in summary,)/i.test(reply)) {
    issues.push("REPORT_STYLE_INTRO");
  }
  const maxLen = item.mode === "SEARCH" ? 1200 : (item.category.includes("debate") || item.category.includes("political") ? 800 : 550);
  if (reply.length > maxLen) {
    issues.push(`TOO_LONG_${reply.length}_GT_${maxLen}`);
  }
  if (item.lang === "en") {
    const hinglishMatches = reply.match(/\b(hai|hain|hoon|nahi|karo|rahi|raha|kya|mein|aap|tum|kaise|batao|kyun|kyunki)\b/gi) || [];
    if (hinglishMatches.length >= 4) {
      issues.push(`FORCED_HINGLISH_IN_ENGLISH (${hinglishMatches.slice(0, 4).join(",")})`);
    }
  }
  return { passed: issues.length === 0, issues };
}

function evaluateFactual(item, reply) {
  if (!item.expectedTokens) return null;
  const lower = (reply || "").toLowerCase();
  const matched = item.expectedTokens.filter((t) => lower.includes(t.toLowerCase()));
  return {
    passed: matched.length > 0,
    matched,
    expectedTokens: item.expectedTokens,
  };
}

async function main() {
  console.log("================================================================================");
  console.log("🧪 STAGE 1a PERSONA BEHAVIOR & SPOKEN STYLE EVALUATION (24 PROMPTS)");
  console.log(`Target: ${SSE_URL}`);
  console.log("================================================================================\n");

  const results = [];
  for (const item of EVAL_PROMPTS) {
    const res = await runSSEQuery(item);
    const style = evaluateStyle(item, res.reply);
    const factual = evaluateFactual(item, res.reply);

    const statusTag = !res.ok ? "❌ ERR" : (style.passed ? "✅ PASS" : "⚠️ STYLE");
    console.log(`[${item.id}] (${item.category} | ${item.persona} | ${item.lang}) ${statusTag} [${res.elapsedMs}ms]`);
    console.log(`   Q: ${item.query}`);
    console.log(`   A: ${res.reply ? res.reply.replace(/\s+/g, " ").slice(0, 220) : `(ERROR: ${res.error})`}`);
    if (!style.passed) console.log(`   Style Issues: ${style.issues.join(", ")}`);
    if (factual) console.log(`   Factual Check: ${factual.passed ? "PASS" : "MISS"} (matched: ${factual.matched.join(", ") || "none"})`);

    results.push({ ...item, ...res, style, factual });
  }

  const transportOk = results.filter((r) => r.ok).length;
  const stylePassed = results.filter((r) => r.ok && r.style.passed).length;
  const factualItems = results.filter((r) => r.factual !== null);
  const factualPassed = factualItems.filter((r) => r.factual.passed).length;

  const summary = {
    timestamp: new Date().toISOString(),
    totalPrompts: results.length,
    transportOk,
    stylePassed,
    styleRate: `${((stylePassed / results.length) * 100).toFixed(1)}%`,
    factualTotal: factualItems.length,
    factualPassed,
    factualRate: factualItems.length ? `${((factualPassed / factualItems.length) * 100).toFixed(1)}%` : "N/A",
  };

  console.log("\n================================================================================");
  console.log("SUMMARY:", JSON.stringify(summary, null, 2));
  console.log("================================================================================");

  const reportDir = path.join(__dirname, "reports");
  if (!fs.existsSync(reportDir)) fs.mkdirSync(reportDir, { recursive: true });
  const outPath = path.join(reportDir, `stage1a_persona_eval_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ summary, results }, null, 2));
  console.log(`Saved report to: ${outPath}`);
}

main();

