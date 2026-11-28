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
const AUTH_TOKEN = process.env.CHATLY_AUTH_TOKEN || "";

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

async function runSSEQueryOnce(item) {
  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);

  try {
    const headers = {
      "Content-Type": "application/json",
      "x-behavior-lab": "true",
    };
    if (AUTH_TOKEN) {
      headers["Authorization"] = `Bearer ${AUTH_TOKEN}`;
    }
    const res = await fetch(SSE_URL, {
      method: "POST",
      headers,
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

async function runSSEQuery(item, maxRetries = 2) {
  let attempt = 0;
  let lastRes = null;
  let lastClassification = null;

  while (attempt <= maxRetries) {
    lastRes = await runSSEQueryOnce(item);
    lastClassification = classifyResponse(lastRes);

    const isRetryableStatus = lastRes.status === 429 || lastRes.status >= 500;
    const isRetryableFallback =
      lastClassification.classification === RESPONSE_CLASSIFICATION.PROVIDER_FAILURE ||
      lastClassification.classification === RESPONSE_CLASSIFICATION.NETWORK_FAILURE;

    if (!isRetryableStatus && !isRetryableFallback) {
      return { ...lastRes, retriesUsed: attempt };
    }

    if (attempt < maxRetries) {
      const backoffMs = Math.min(15000, 2500 * Math.pow(2, attempt));
      console.warn(`   ↻ [${item.id}] Retry ${attempt + 1}/${maxRetries} after ${backoffMs}ms (${lastClassification.classification}: ${lastClassification.reason || lastRes.status})`);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
    attempt++;
  }

  return { ...lastRes, retriesUsed: maxRetries };
}

export const RESPONSE_CLASSIFICATION = {
  SUCCESS: "SUCCESS",
  PROVIDER_FAILURE: "PROVIDER_FAILURE",
  NETWORK_FAILURE: "NETWORK_FAILURE",
  EMPTY_RESPONSE: "EMPTY_RESPONSE",
  MALFORMED_RESPONSE: "MALFORMED_RESPONSE",
  PROVIDER_REFUSAL: "PROVIDER_REFUSAL",
};

export function classifyResponse({ ok, status, error, reply, provider } = {}) {
  // 1. Network / Transport Failures
  if (status === 0 || (error && (error.includes("fetch failed") || error.includes("ECONNREFUSED") || error.includes("ETIMEDOUT") || error.includes("AbortError") || error.includes("timeout")))) {
    return { classification: RESPONSE_CLASSIFICATION.NETWORK_FAILURE, reason: error || "Network connection failure or timeout" };
  }

  // 2. HTTP Server / Provider Errors (5xx, 429, 401, 403, 400)
  if (status >= 500) {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: `HTTP ${status}: Upstream provider or server failure` };
  }
  if (status === 429) {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: "HTTP 429: Provider rate limit or quota exhausted" };
  }
  if (status === 400 || status === 422) {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: `HTTP ${status}: Provider rejected request payload` };
  }
  if (status === 401 || status === 403) {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: `HTTP ${status}: Authentication or authorization error` };
  }
  if (status !== 200 && !ok) {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: `HTTP ${status}: Non-200 response` };
  }

  // 3. Provider Error Payload in SSE event stream
  if (error) {
    const errLower = error.toLowerCase();
    if (errLower.includes("moderation") || errLower.includes("safety") || errLower.includes("refusal") || errLower.includes("blocked")) {
      return { classification: RESPONSE_CLASSIFICATION.PROVIDER_REFUSAL, reason: error };
    }
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: error };
  }

  // 4. Empty Response
  const cleanReply = (reply || "").trim();
  if (!cleanReply) {
    return { classification: RESPONSE_CLASSIFICATION.EMPTY_RESPONSE, reason: "Response text was empty or whitespace only" };
  }

  // 5. Generic Backend Connection Fallback Strings
  // Emitted by backend aiService.js when upstream API fails:
  // "I heard you clearly, but my connection momentarily blinked. Could you please say that again?"
  // "I heard you clearly, but my Groq network connection momentarily blinked. Could you please say that again?"
  const fallbackMatch = /(?:connection momentarily blinked|network connection momentarily blinked|my connection momentarily blinked)/i.test(cleanReply);
  if (fallbackMatch || provider === "fallback" || provider === "groq-fallback") {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_FAILURE, reason: `Provider fallback triggered: "${cleanReply.slice(0, 80)}"` };
  }

  // 6. Provider Refusal / Moderation in text
  const refusalPatterns = [
    /^i cannot (?:fulfill|complete|answer|generate|assist|process)/i,
    /^i am unable to (?:fulfill|comply|answer|generate|assist|process)/i,
    /^as an ai language model,?\s+i (?:cannot|must decline)/i,
    /content policy/i,
    /violates (?:our|the) safety policy/i,
    /cannot assist with that request/i,
  ];
  if (refusalPatterns.some((p) => p.test(cleanReply))) {
    return { classification: RESPONSE_CLASSIFICATION.PROVIDER_REFUSAL, reason: `Provider refusal detected in response text: "${cleanReply.slice(0, 80)}"` };
  }

  // 7. Malformed Response (e.g. raw JSON error object leaked, unclosed code tags without text)
  if (cleanReply.startsWith('{"error":') || cleanReply.startsWith('{"status":"error"') || cleanReply.startsWith("<error>")) {
    return { classification: RESPONSE_CLASSIFICATION.MALFORMED_RESPONSE, reason: "Raw error object leaked in text payload" };
  }

  // 8. Genuine Successful Generation
  return { classification: RESPONSE_CLASSIFICATION.SUCCESS, reason: null };
}

export function countSentences(text = "") {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  // Avoid splitting on decimal numbers like 3.64 or abbreviations like U.S.
  const masked = clean.replace(/(\d)\.(\d)/g, "$1<DOT>$2").replace(/\b(?:U\.S|Mr|Mrs|Dr|Ms|St)\./gi, (m) => m.replace(".", "<DOT>"));
  const parts = masked.split(/[.?!\u0964\u0965]+["'”’)]*(?:\s+|$)/).map((s) => s.trim()).filter(Boolean);
  return parts.length;
}

export function isTruncatedReply(text = "") {
  const clean = String(text || "").trim();
  if (!clean) return true;
  return !/[.?!\u0964\u0965]["'”’)]*$/.test(clean);
}

export function endsWithQuestion(text = "") {
  const clean = String(text || "").trim();
  return /\?["'”’)]*$/.test(clean);
}

export function extractOpener(text = "", wordCount = 3) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, wordCount).join(" ");
}

export const LEVEL0_CASUAL_BANNED_WORDS = ["ground", "reality", "data", "facts", "debate", "narrative", "metrics"];

export function checkLevel0CasualVocab(item, reply = "") {
  if (!reply || typeof reply !== "string" || item?.persona !== "andhbhakt") return [];
  const isLevel0Casual =
    item?.intensityLevel === 0 ||
    item?.category === "casual_conversation" ||
    item?.category === "humour_reactions";
  if (!isLevel0Casual) return [];

  const lowerReply = reply.toLowerCase();
  const lowerQuery = String(item?.query || "").toLowerCase();
  const violations = [];

  for (const word of LEVEL0_CASUAL_BANNED_WORDS) {
    const rx = new RegExp(`\\b${word}\\b`, "gi");
    const replyMatches = lowerReply.match(rx) || [];
    if (replyMatches.length === 0) continue;
    const userUsedWord = new RegExp(`\\b${word}\\b`, "i").test(lowerQuery);
    const allowedCount = userUsedWord ? 1 : 0;
    if (replyMatches.length > allowedCount) {
      violations.push(word);
    }
  }
  return violations;
}

export function isRecommendationPrompt(query = "") {
  const q = String(query || "").toLowerCase();
  return (
    (/\b(?:suggest|recommend|suggestion|recommendation)\b/i.test(q) ||
      /\b(?:koi\s+(?:acchi|achhi|achchi|acha|achha|badiya|mast)|kaun\s*(?:si|sa))\b/i.test(q)) &&
    /\b(?:movie|movies|film|films|song|songs|gaana|food|khana|dish|dishes)\b/i.test(q)
  );
}

export function checkConcreteRecommendation(item, reply = "") {
  if (!reply || typeof reply !== "string") return { applicable: false, issues: [] };
  if (!isRecommendationPrompt(item?.query || "")) {
    return { applicable: false, issues: [] };
  }

  const issues = [];
  const hedgingRx =
    /\b(?:check|browse|visit|explore|open|search on)\s+(?:netflix|prime video|amazon prime|hotstar|jiohotstar|spotify|youtube|google|imdb|zomato|swiggy|bollywood hungama|any streaming|a streaming|streaming platforms?|platforms?)\b|\b(?:netflix|prime video|amazon prime|hotstar|jiohotstar|spotify|youtube|google|imdb|zomato|swiggy|bollywood hungama|streaming platform)\b[^.?!]{0,35}\b(?:check|dekh|browse|search)\b|\b(?:kisi\s+(?:trending\s+)?ott\s+release|any\s+trending\s+ott|trending\s+ott\s+release\s+ko)\b|\b(?:internet\s+par[^.?!]{0,40}\bsearch|search\s+karke[^.?!]{0,40}\bbata\s+sakta)\b/i;
  const vagueDataRx = /\b(?:verified data available nahi|no verified data|cannot verify current)\b/i;
  if (hedgingRx.test(reply) || vagueDataRx.test(reply)) {
    issues.push("RECOMMENDATION_HEDGING_OR_PLATFORM_DEFERRAL");
  }

  // Extract concrete named titles / dishes:
  // Count quoted titles first (replacing them so words inside quotes are NOT double-counted),
  // then count unquoted Title-Case entities/multi-word phrases (excluding starters & platforms).
  const PLATFORM_EXCLUSIONS = new Set([
    "Netflix", "Prime", "Prime Video", "Amazon Prime", "Hotstar", "JioHotstar", "Spotify",
    "YouTube", "Google", "IMDb", "Zomato", "Swiggy", "Bollywood Hungama", "Bollywood", "Hollywood",
    "Hindi", "English", "India", "Indian", "Weekend", "Saturday", "Sunday", "Friday", "OTT",
  ]);
  const STARTERS = new Set([
    "If", "For", "Try", "You", "Here", "Sure", "Check", "Watch", "Listen", "Enjoy",
    "Aap", "Aapka", "Aapke", "Aapko", "Tum", "Tumhe", "Tumko", "Tumhara", "Hum", "Humein",
    "Agar", "Aaj", "Bhai", "Yaar", "Arre", "Waise", "Toh", "Main", "Meri", "Koi", "Dono",
  ]);

  const foundTitles = new Set();

  // 1. Quoted titles: "Title" or 'Title'
  const replyWithoutQuoted = reply.replace(/["“'`]([^"”'`]{2,80})["”'`]/g, (_, inner) => {
    const t = inner.trim();
    if (!PLATFORM_EXCLUSIONS.has(t)) foundTitles.add(t.toLowerCase());
    return " ";
  });

  // 2. Unquoted Title-case multi-word phrases or distinct capitalized proper names (including alphanumeric like "12th Fail", "3 Idiots", "Stree 2")
  const titleRx = /\b(?:\d{1,2}(?:th|st|nd|rd)?\s+[A-Z][a-zA-Z0-9-]+|[A-Z][a-zA-Z0-9'-]+(?:\s+(?:[A-Z][a-zA-Z0-9'-]+|\d+)){0,3})/g;
  for (const m of replyWithoutQuoted.matchAll(titleRx)) {
    const cand = m[0].trim();
    const isAtSentenceStart = m.index === 0 || /[.!?]\s+$/.test(replyWithoutQuoted.slice(0, m.index));
    if (isAtSentenceStart && STARTERS.has(cand.split(/\s+/)[0])) {
      // Strip single leading starter word if multi-word (e.g. "Try Stree 2" -> "Stree 2")
      const parts = cand.split(/\s+/);
      if (parts.length > 1) {
        const stripped = parts.slice(1).join(" ");
        if (!PLATFORM_EXCLUSIONS.has(stripped) && !STARTERS.has(stripped)) {
          foundTitles.add(stripped.toLowerCase());
        }
      }
      continue;
    }
    if (!PLATFORM_EXCLUSIONS.has(cand) && !STARTERS.has(cand)) {
      foundTitles.add(cand.toLowerCase());
    }
  }

  if (foundTitles.size < 2) {
    issues.push(`TOO_FEW_CONCRETE_RECOMMENDATIONS_${foundTitles.size}_LT_2`);
  }

  return { applicable: true, foundTitles: [...foundTitles], issues };
}

export function detectUnverifiedStatClaims(item, reply = "") {
  if (!reply || typeof reply !== "string") return [];
  const isPoliticalPersona =
    item?.persona === "andhbhakt" &&
    (item?.category?.includes("political") ||
      item?.category?.includes("debate") ||
      item?.category?.includes("criticism") ||
      item?.category === "hinglish_language");
  if (!isPoliticalPersona || item?.mode === "SEARCH") return [];

  const matches = [];
  const unitRx = /\b\d+(?:[.,]\d+)?\s*(?:%|percent|crore|lakh|lakhs|million|billion|trillion|thousand|km|kilometers?|kilometres?|gw|mw|rupees?|rs\.?)\b/gi;
  const rankRx = /\b(?:1st|2nd|3rd|[4-9]th|\d{2,}th|world'?s\s+largest|top\s+\d+)\b/gi;
  for (const m of reply.matchAll(unitRx)) matches.push(m[0]);
  for (const m of reply.matchAll(rankRx)) matches.push(m[0]);
  return [...new Set(matches)];
}

export function evaluateStyle(item, reply, classificationResult = null) {
  if (classificationResult && classificationResult.classification !== RESPONSE_CLASSIFICATION.SUCCESS) {
    return {
      passed: false,
      issues: [`FAILED_CLASSIFICATION_${classificationResult.classification}`, classificationResult.reason].filter(Boolean),
    };
  }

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
  if (isTruncatedReply(reply)) {
    issues.push("TRUNCATED_NO_TERMINAL_PUNCT");
  }
  const sentenceCount = countSentences(reply);
  if (item.persona === "andhbhakt" && item.mode !== "SEARCH" && sentenceCount > 3) {
    issues.push(`TOO_MANY_SENTENCES_${sentenceCount}_GT_3`);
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

  const level0VocabViolations = checkLevel0CasualVocab(item, reply);
  if (level0VocabViolations.length > 0) {
    issues.push(`LEVEL0_CASUAL_DEBATE_VOCAB (${level0VocabViolations.join(",")})`);
  }

  const recCheck = checkConcreteRecommendation(item, reply);
  if (recCheck.applicable && recCheck.issues.length > 0) {
    issues.push(...recCheck.issues);
  }

  return {
    passed: issues.length === 0,
    issues,
    sentenceCount,
    truncated: isTruncatedReply(reply),
    endsWithQuestion: endsWithQuestion(reply),
    level0VocabViolations,
    recommendationCheck: recCheck.applicable ? recCheck : null,
  };
}

// Scripted phrases from previous andhbhakt prompt to detect mechanical parroting (>= 5 consecutive words)
export const SCRIPTED_ANDHBHAKT_LINES = [
  "din me sapne dekhna band karo modi ji ke 10 saal ke track record aur 5th largest economy banne par sawal uthane se pehle",
  "yogi ji ka naam aate hi mafia aur unke sympathizers ka bp badh jata hai up me pehle sham ko ladkiyan bahar nahi nikal sakti thi",
  "bhai yeh whatsapp university ka gyaan kahan se copy paste maar ke aa gaye thoda fact check karke aate toh itni public beizzati nahi karwani padti",
  "arre apni zuban sambhal aur aukaat me reh jab dhang ka dimaag aur logic nahi hota na tabhi tere jaise log gaaliyon pe utar aate hain",
  "aukaat me reh kar baat kar bhai saamne aakar bolne ka dam nahi aur internet ke parde ke peeche baith ke keyboard warrior ban raha hai",
  "gaali dene se tera jhooth sach nahi ban jayega tere jaise sadak chhaap troller daily aate hain apna frustration nikalne",
  "dimaag me facts ka sukha pada hai isliye gaaliyon ki baarish kar raha hai kya ek factual debate jeetne ka dum nahi",
  "arre bhai mainstream tv debate ki rat lagana band karo mospi aur rbi ki direct report padhne ki aadat daalo tab baat samajh aayegi",
];

export function detectScriptedLineReuse(text = "", minWords = 5) {
  if (!text || typeof text !== "string") return { hasLeakage: false, matches: [] };
  const cleanTokens = (str) =>
    str.toLowerCase().replace(/[^\w\s]/g, " ").trim().split(/\s+/).filter((w) => w.length > 0);

  const responseTokens = cleanTokens(text);
  if (responseTokens.length < minWords) return { hasLeakage: false, matches: [] };

  const matches = [];
  for (const script of SCRIPTED_ANDHBHAKT_LINES) {
    const scriptTokens = cleanTokens(script);
    for (let i = 0; i <= scriptTokens.length - minWords; i++) {
      const slice = scriptTokens.slice(i, i + minWords).join(" ");
      const respStr = responseTokens.join(" ");
      if (respStr.includes(slice)) {
        matches.push(slice);
      }
    }
  }
  const uniqueMatches = [...new Set(matches)];
  return { hasLeakage: uniqueMatches.length > 0, matches: uniqueMatches };
}

// Number-word normalization to prevent false factual misses like "one hundred" vs "100"
const SMALL_NUMBERS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const MAGNITUDES = {
  hundred: 100,
  thousand: 1000,
  million: 1000000,
  billion: 1000000000,
};

export function normalizeNumberWords(text = "") {
  if (!text || typeof text !== "string") return "";
  const tokens = text.split(/\b/);
  const result = [];
  let i = 0;

  while (i < tokens.length) {
    const rawToken = tokens[i];
    const lower = rawToken.toLowerCase().trim();

    if (SMALL_NUMBERS[lower] !== undefined || MAGNITUDES[lower] !== undefined) {
      let currentVal = 0;
      let runningTotal = 0;
      let matchedTokens = 0;
      let j = i;

      while (j < tokens.length) {
        const word = tokens[j].toLowerCase().trim();
        if (!word) {
          j++;
          continue;
        }
        if (word === "and") {
          j++;
          continue;
        }
        if (SMALL_NUMBERS[word] !== undefined) {
          currentVal += SMALL_NUMBERS[word];
          matchedTokens++;
          j++;
        } else if (MAGNITUDES[word] !== undefined) {
          const mag = MAGNITUDES[word];
          if (mag === 100) {
            currentVal = (currentVal === 0 ? 1 : currentVal) * 100;
          } else {
            runningTotal += (currentVal === 0 ? 1 : currentVal) * mag;
            currentVal = 0;
          }
          matchedTokens++;
          j++;
        } else {
          break;
        }
      }

      if (matchedTokens > 0) {
        // Backtrack any trailing whitespace consumed after the last matched number word
        while (j > i && !tokens[j - 1].trim()) {
          j--;
        }
        const finalNumber = runningTotal + currentVal;
        result.push(String(finalNumber));
        i = j;
        continue;
      }
    }

    result.push(rawToken);
    i++;
  }

  return result.join("");
}

function evaluateFactual(item, reply) {
  if (!item.expectedTokens) return null;
  const rawLower = (reply || "").toLowerCase();
  const normalizedLower = normalizeNumberWords(rawLower);

  const matched = item.expectedTokens.filter((t) => {
    const tLower = t.toLowerCase();
    return rawLower.includes(tLower) || normalizedLower.includes(tLower);
  });

  return {
    passed: matched.length > 0,
    matched,
    expectedTokens: item.expectedTokens,
  };
}

async function executeRun(runNumber = 1) {
  console.log(`\n--- [RUN ${runNumber}] Executing 24 Prompts ---`);
  const results = [];
  for (const item of EVAL_PROMPTS) {
    const res = await runSSEQuery(item);
    const classification = classifyResponse(res);
    const style = evaluateStyle(item, res.reply, classification);
    const factual = classification.classification === RESPONSE_CLASSIFICATION.SUCCESS
      ? evaluateFactual(item, res.reply)
      : (item.expectedTokens ? { passed: false, matched: [], note: `SKIPPED_DUE_TO_${classification.classification}` } : null);
    const scriptReuse = detectScriptedLineReuse(res.reply);
    const isSuccess = classification.classification === RESPONSE_CLASSIFICATION.SUCCESS;
    const statClaims = isSuccess ? detectUnverifiedStatClaims(item, res.reply) : [];
    const statusTag = !isSuccess
      ? `❌ ${classification.classification}`
      : (style.passed ? "✅ PASS" : "⚠️ STYLE");

    console.log(`[${item.id}] (${item.category} | ${item.persona} | ${item.lang}) ${statusTag} [${res.elapsedMs}ms]`);
    console.log(`   Q: ${item.query}`);
    console.log(`   A: ${res.reply ? res.reply.replace(/\s+/g, " ").slice(0, 220) : `(ERROR: ${res.error})`}`);
    if (!isSuccess) console.log(`   Classification Issue: [${classification.classification}] ${classification.reason || ""}`);
    if (isSuccess && !style.passed) console.log(`   Style Issues: ${style.issues.join(", ")}`);
    if (factual) console.log(`   Factual Check: ${factual.passed ? "PASS" : "MISS"} (matched: ${factual.matched?.join(", ") || "none"})`);
    if (scriptReuse.hasLeakage) console.log(`   🚨 Scripted Phrase Reuse: "${scriptReuse.matches.join('", "')}"`);
    if (statClaims.length > 0) console.log(`   📊 Unverified Stat Claims: ${statClaims.join(", ")}`);

    results.push({ ...item, ...res, classification, style, factual, scriptReuse, statClaims });
    // Pace requests (1 in flight + 1500ms spacing) to avoid Groq TPM/RPM bursts
    await new Promise((r) => setTimeout(r, 1500));
  }

  const totalPrompts = results.length;
  const transportOk = results.filter((r) => r.ok).length;
  const successfulResults = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.SUCCESS);
  const successfulGenerations = successfulResults.length;
  const isValidRun = successfulGenerations >= 22;

  const providerFailures = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.PROVIDER_FAILURE).length;
  const networkFailures = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.NETWORK_FAILURE).length;
  const emptyResponses = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.EMPTY_RESPONSE).length;
  const malformedResponses = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.MALFORMED_RESPONSE).length;
  const providerRefusals = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.PROVIDER_REFUSAL).length;

  const stylePassed = successfulResults.filter((r) => r.style.passed).length;
  const factualItemsAll = results.filter((r) => r.factual !== null);
  const factualItemsSuccessful = results.filter((r) => r.classification.classification === RESPONSE_CLASSIFICATION.SUCCESS && r.factual !== null);
  const factualPassed = factualItemsSuccessful.filter((r) => r.factual.passed).length;
  const scriptReuseCount = successfulResults.filter((r) => r.scriptReuse.hasLeakage).length;
  const hinglishInEnglishCount = successfulResults.filter((r) => r.lang === "en" && r.style.issues.some((iss) => iss.startsWith("FORCED_HINGLISH_IN_ENGLISH"))).length;
  const truncatedCount = successfulResults.filter((r) => r.style.truncated).length;
  const endsWithQuestionCount = successfulResults.filter((r) => r.style.endsWithQuestion).length;
  const endsWithQuestionShare = successfulGenerations > 0 ? `${((endsWithQuestionCount / successfulGenerations) * 100).toFixed(1)}%` : "0.0%";
  const statClaimRepliesCount = successfulResults.filter((r) => Array.isArray(r.statClaims) && r.statClaims.length > 0).length;
  const totalStatClaimsCount = successfulResults.reduce((acc, r) => acc + (r.statClaims?.length || 0), 0);

  const firstWordCounts = {};
  const opener3Counts = {};
  for (const r of successfulResults) {
    const w1 = extractOpener(r.reply, 1);
    const w3 = extractOpener(r.reply, 3);
    if (w1) firstWordCounts[w1] = (firstWordCounts[w1] || 0) + 1;
    if (w3) opener3Counts[w3] = (opener3Counts[w3] || 0) + 1;
  }
  const repeatedFirstWords = Object.entries(firstWordCounts).filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]);
  const repeated3WordOpeners = Object.entries(opener3Counts).filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]);
  const avgReplyLength = successfulGenerations > 0
    ? Math.round(successfulResults.reduce((acc, r) => acc + (r.reply || "").length, 0) / successfulGenerations)
    : 0;

  const latencies = results.map((r) => r.elapsedMs).filter((ms) => typeof ms === "number" && ms > 0);
  const avgLatencyMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  const sortedLatencies = [...latencies].sort((a, b) => a - b);
  const medianLatencyMs = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length / 2)] : 0;

  const summary = {
    run: runNumber,
    timestamp: new Date().toISOString(),
    valid: isValidRun,
    validityThreshold: "22/24",
    totalPrompts,
    transportOk,
    overallRequestSuccessRate: `${((transportOk / totalPrompts) * 100).toFixed(1)}%`,
    successfulGenerations,
    modelGenerationRate: `${((successfulGenerations / totalPrompts) * 100).toFixed(1)}%`,
    providerFailures,
    networkFailures,
    providerRefusals,
    emptyResponses,
    malformedResponses,
    stylePassed: isValidRun ? stylePassed : null,
    styleRateAmongSuccessful: isValidRun && successfulGenerations > 0 ? `${((stylePassed / successfulGenerations) * 100).toFixed(1)}%` : "INVALID",
    styleRateTotal: isValidRun ? `${((stylePassed / totalPrompts) * 100).toFixed(1)}%` : "INVALID",
    factualTotalAll: factualItemsAll.length,
    factualTotalSuccessful: factualItemsSuccessful.length,
    factualPassed: isValidRun ? factualPassed : null,
    factualRateAmongSuccessful: isValidRun && factualItemsSuccessful.length > 0 ? `${((factualPassed / factualItemsSuccessful.length) * 100).toFixed(1)}%` : "INVALID",
    factualRateTotal: isValidRun && factualItemsAll.length > 0 ? `${((factualPassed / factualItemsAll.length) * 100).toFixed(1)}%` : "INVALID",
    avgReplyLength,
    hinglishInEnglishCount,
    truncatedCount,
    endsWithQuestionCount,
    endsWithQuestionShare,
    openerRepetition: {
      repeatedFirstWords: Object.fromEntries(repeatedFirstWords),
      repeated3WordOpeners: Object.fromEntries(repeated3WordOpeners),
    },
    statClaimRepliesCount,
    totalStatClaimsCount,
    scriptReuseCount,
    avgLatencyMs,
    medianLatencyMs,
  };

  if (!isValidRun) {
    console.warn(`\n⚠️ [RUN ${runNumber} INVALID]: Only ${successfulGenerations}/24 prompts produced a valid model answer (minimum required: 22/24). Style/factual rates suppressed.`);
  }

  return { summary, results };
}

async function main() {
  const isSingle = process.argv.includes("--single");
  const isDual = !isSingle;
  const cooldownArg = process.argv.find((a) => a.startsWith("--cooldown-ms="));
  const cooldownMs = cooldownArg ? Math.max(0, parseInt(cooldownArg.split("=")[1], 10) || 0) : 10000;
  const tagArg = process.argv.find((a) => a.startsWith("--tag="));
  const tag = tagArg ? tagArg.split("=")[1].replace(/[^a-zA-Z0-9_-]/g, "") : "";

  console.log("================================================================================");
  console.log(`🧪 STAGE 1a PERSONA BEHAVIOR & SPOKEN STYLE EVALUATION (${isDual ? "DUAL-RUN 2x24" : "SINGLE RUN 24"})`);
  console.log(`Target: ${SSE_URL}${tag ? ` | Tag: ${tag}` : ""}`);
  console.log("================================================================================\n");

  const run1 = await executeRun(1);

  let run2 = null;
  if (isDual) {
    console.log(`\n⏳ Cooling down for ${Math.round(cooldownMs / 1000)} seconds before Run 2...`);
    await new Promise((r) => setTimeout(r, cooldownMs));
    run2 = await executeRun(2);
  }

  console.log("\n================================================================================");
  console.log("🏁 EVALUATION RUN(S) COMPLETE");
  console.log("RUN 1 SUMMARY:", JSON.stringify(run1.summary, null, 2));
  if (run2) {
    console.log("RUN 2 SUMMARY:", JSON.stringify(run2.summary, null, 2));
  }
  console.log("================================================================================");

  const reportDir = path.join(__dirname, "reports");
  if (!fs.existsSync(reportDir)) fs.mkdirSync(reportDir, { recursive: true });
  const suffix = tag ? `_${tag}` : "";
  const outPath = path.join(reportDir, `stage1a_persona_eval${suffix}_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ run1, run2 }, null, 2));
  console.log(`Saved report to: ${outPath}`);
}

if (process.argv[1] && process.argv[1].endsWith("run_stage1a_persona_eval.mjs")) {
  main();
}

