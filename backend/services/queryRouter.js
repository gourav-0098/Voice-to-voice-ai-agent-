/**
 * Fast Deterministic Query Intelligence Router for Chatly Voice AI
 * 
 * Target Latency: < 3ms (zero LLM calls, zero network roundtrips)
 * 
 * Classifies speech queries into actionable retrieval pathways:
 * - CHIT_CHAT: Greetings, compliments, short conversational turns -> Bypass RAG (TTFT ~100ms)
 * - MEMORY: Questions referencing prior dialogue or user facts -> Search local session memory
 * - POLITICAL_STATIC: Historical, legal, constitutional questions -> Qdrant Static RAG
 * - POLITICAL_CURRENT: Breaking speeches, live today events, recent statements -> Parallel Live Search
 * - FACT_CHECK: Explicit claims, numerical assertions, viral fact-checks -> Structured Evidence Verification
 * - GENERAL_KNOWLEDGE: Science, concepts, definitions -> Qdrant / Wiki Knowledge
 */

import {
  CANONICAL_MODES,
  normalizeConversationMode,
  isPersonaMode,
  isResearchMode,
} from "./modeContract.js";

// Chit chat greetings & pleasantries
const CHIT_CHAT_PATTERN = /\b(hi|hello|hey|namaste|pranam|kaise ho|kya hal|kya haal|what is your name|who are you|good morning|good afternoon|good evening|good night|bye|alvida|shukriya|dhanyawad|thanks|thank you|aap kaun ho|tum kaun ho|bolona|haan bolo|kya chal raha hai|sab badhiya|haha|hahaha|sahi bola|bilkul sahi|sahi baat hai|arre waah|wah|bhai kya scene hai|aur batao|aur sunao|nice joke|tell me a joke|koi joke sunao|make me smile|cheer me up|great job|well done|good job|i agree|agree with you)\b/i;

// Memory recall patterns
const MEMORY_PATTERN = /(what did i (say|tell|ask)|maine kya (kaha|bola|pucha)|remember when|do you remember|pehle maine|last question|previous question|pichla sawal|pichle sawal)/i;

const LIVE_BREAKING_PATTERN = /\b(today|aaj|aaj ka|aaj ki|tonight|yesterday|kal ka|kal ki|latest|breaking|recent|abhi|current|ab tak|right now|live|update|statement today|bhashan|rally)\b/i;

const DEEP_VERIFICATION_PATTERN = /\b(deep fact check|thoroughly verify|detail me check|detail fact check|cross verify|sach hai ya jhooth|is it actually true|fact check this)\b/i;

const FACT_CHECK_PATTERN = /\b(fact check|is it true|sach hai|fake news|claim|stat|percentage|crore jobs|did modi|did congress|kya yeh sach hai|jhuth hai|asliyat kya hai)\b/i;

// Factual & biographical inquiry pattern (DOB, birthdate, parents, family, education, lookup requests)
const FACTUAL_INQUIRY_PATTERN = /\b(dob|date of birth|born|birthday|birth date|birthplace|janam|janmadin|father|mother|parents|parent|family|wife|husband|spouse|son|daughter|brother|sister|children|education|degree|qualification|college|school|real name|full name|age|umar|kiske bete|pita|mata|kon the|kaun the|who was|who is|when was|where was|village|hometown|net worth|height|biography|biodata|tell me the|tell me about|batao|dhundo|search for|what is the name of|kiske pita|kab paida|kab mare|death date|passed away|died|cause of death)\b/i;

// Political keywords checked with word boundaries to avoid false positives (e.g. 'aap' in 'aap kaise ho')
const POLITICAL_KEYWORDS = [
  "\\bmodi\\b", "\\bbjp\\b", "\\bcongress\\b", "\\brahul\\b", "\\bgandhi\\b", "\\bkejriwal\\b", "\\bsarkar\\b",
  "\\bgovernment\\b", "\\belection\\b", "\\bchunav\\b", "\\bvote\\b", "\\bvoter\\b", "\\bparliament\\b", "\\bsansad\\b",
  "\\bsupreme court\\b", "\\barticle 370\\b", "\\bram mandir\\b", "\\bayodhya\\b", "\\bucc\\b", "\\bcaa\\b",
  "\\bnrc\\b", "\\bplfs\\b", "\\bunemployment\\b", "\\bberojgari\\b", "\\bnaukri\\b", "\\bscam\\b", "\\bcorruption\\b",
  "\\bghotala\\b", "\\binflation\\b", "\\bmehangai\\b", "\\bpetrol\\b", "\\bdiesel\\b", "\\bgdp\\b", "\\beconomy\\b",
  "\\bchina border\\b", "\\blac\\b", "\\bpakistan\\b", "\\bsurgical strike\\b", "\\bkisan\\b", "\\bfarmer\\b",
  "\\bmsp\\b", "\\bprotest\\b", "\\bschemes\\b", "\\byojana\\b", "\\bmudra\\b", "\\bpm awas\\b", "\\bration\\b",
  "\\bupi\\b", "\\bdigital payment\\b", "\\binfrastructure\\b", "\\bvande bharat\\b", "\\bvikas\\b"
];

const STATIC_POLITICAL_INDICATORS = [
  "history", "itihas", "when was", "kab hua", "origin", "background",
  "article 370", "supreme court verdict", "constitution", "samvidhan",
  "preamble", "amendment", "act 19", "emergency 1975", "babri", "ayodhya verdict"
];

/**
 * Deterministically routes user speech query in < 3ms
 * 
 * @param {string} queryText - User's transcribed speech
 * @param {Object} [options]
 * @param {string} [options.persona] - Active character persona (e.g. 'andhbhakt', 'priya', 'rational')
 * @param {number} [options.historyLength] - Number of previous turns in dialogue
 * @returns {Object} Route decision
 */
export function routeQuery(queryText, options = {}) {
  const opts = typeof options === "string" ? { persona: options } : (options || {});
  const { persona = "default", historyLength = 0 } = opts;
  const tStart = performance.now();
  const q = (queryText || "").trim();
  const lowerQ = q.toLowerCase();
  const wordCount = lowerQ.split(/\s+/).filter(Boolean).length;

  let intent = "GENERAL_KNOWLEDGE";
  let mode = "FAST";
  let needsLiveSearch = false;
  let needsRag = true;
  let confidence = 0.90;
  let detectedTopic = "general";

  // Check 0: Deep verification trigger
  if (DEEP_VERIFICATION_PATTERN.test(lowerQ)) {
    mode = "DEEP";
  }

  const isPolitical = POLITICAL_KEYWORDS.some((kw) => new RegExp(kw, "i").test(lowerQ));
  const isCasualRecommendation =
    !isPolitical &&
    (/\b(?:suggest|recommend|suggestion|recommendation)\b/i.test(lowerQ) ||
      /\b(?:koi\s+(?:acchi|achhi|achchi|acha|achha|badiya|mast|best)|kaun\s*(?:si|sa))\b/i.test(lowerQ)) &&
    /\b(?:movie|movies|film|films|cinema|song|songs|gaana|gaane|music|track|playlist|food|khana|dish|dishes|recipe|snack|snacks|breakfast|lunch|dinner|sweet|dessert|street food|restaurant|cafe|book|novel|series|show)\b/i.test(lowerQ);

  const isCasualBanter =
    !isPolitical &&
    !FACTUAL_INQUIRY_PATTERN.test(lowerQ) &&
    !FACT_CHECK_PATTERN.test(lowerQ) &&
    !LIVE_BREAKING_PATTERN.test(lowerQ) &&
    (/\b(?:masala chai|ginger tea|coffee|samosa|pakora|whatsapp university|topper|chill|bored|sleepy|tired|hungry|weekend plan|kya scene|masti)\b/i.test(lowerQ) ||
      /\b(?:i just had|just finished|just woke up|having a cup|lagta hai|lagti hai)\b/i.test(lowerQ));

  // Check 1: Chit-chat / Short conversational turns, casual banter, & casual movie/song/food recommendations
  if ((wordCount <= 10 && CHIT_CHAT_PATTERN.test(lowerQ) && !isPolitical) || isCasualBanter || isCasualRecommendation) {
    intent = "CHIT_CHAT";
    needsRag = false;
    needsLiveSearch = false;
    confidence = 0.98;
  }
  // Check 2: Conversational Memory recall
  else if (MEMORY_PATTERN.test(lowerQ)) {
    intent = "MEMORY";
    needsRag = false;
    needsLiveSearch = false;
    confidence = 0.95;
  }
  // Check 3: Fact-Check & Claims
  else if (FACT_CHECK_PATTERN.test(lowerQ)) {
    intent = "FACT_CHECK";
    needsRag = true;
    detectedTopic = "fact_check";
    // If it mentions today/latest, also fire live search
    if (LIVE_BREAKING_PATTERN.test(lowerQ)) {
      needsLiveSearch = true;
    }
  }
  // Check 4: Factual & Biographical Inquiries (Must search web live, bypass ideological RAG chunks when non-political)
  else if (FACTUAL_INQUIRY_PATTERN.test(lowerQ)) {
    intent = "FACTUAL_INQUIRY";
    needsLiveSearch = true;
    needsRag = isPolitical;
    detectedTopic = isPolitical ? "politics" : "factual_biography";
    confidence = 0.98;
  }
  // Check 5: Political detection
  else {
    if (isPolitical) {
      detectedTopic = "politics";
      const isStatic = STATIC_POLITICAL_INDICATORS.some((ind) => lowerQ.includes(ind));
      const isLive = LIVE_BREAKING_PATTERN.test(lowerQ);

      if (isLive) {
        intent = "POLITICAL_CURRENT";
        needsLiveSearch = true;
        needsRag = true;
      } else if (isStatic) {
        intent = "POLITICAL_STATIC";
        needsLiveSearch = false; // Strictly Qdrant indexed knowledge
        needsRag = true;
      } else {
        // General political debate / factual inquiry
        intent = "POLITICAL_DEBATE";
        needsRag = true;
        needsLiveSearch = false;
      }
    } else {
      // General question: check if current live query (e.g. today's weather/scores)
      if (LIVE_BREAKING_PATTERN.test(lowerQ)) {
        intent = "CURRENT_EVENTS";
        needsLiveSearch = true;
        needsRag = false;
      } else {
        intent = "GENERAL_KNOWLEDGE";
        needsRag = wordCount > 3; // very short non-chit-chat queries can skip heavy rag
        needsLiveSearch = false;
      }
    }
  }

  // Independent factual flag: controls accuracy/grounding requirements without erasing persona or debate intensity
  const isFactual =
    intent === "FACTUAL_INQUIRY" ||
    intent === "FACT_CHECK" ||
    FACTUAL_INQUIRY_PATTERN.test(lowerQ);

  // Rhetorical Intensity Inference (Levels 0 to 4, < 0.1ms deterministic)
  // Evaluated independently of factual classification so heated/debate/political cues are preserved.
  let intensityLevel = 0;
  let intensityLabel = "CASUAL_FRIEND";

  const INQUIRY_EXPLANATION_PATTERN = /\b(why do (critics|people|they|opponents)|kyun bolte|kyun kehte|kya reason hai|aisa kyun|matlab kya hai|origin kya hai|samjhao|explain)\b/i;
  const DEBATE_MODE_PATTERN = /\b(let's debate|debate me|prove me wrong|defend this|challenge you|aao debate karein|muqabla|shastraarth)\b/i;
  const ABUSE_PATTERN = /\b(chutiya|gandu|bhenchod|madarchod|harami|kutta|kamina|saale|idiot|stupid|moron|loser|tatti|aukat|bhikhari|bastard|asshole|behenchod|mc|bc|gaali|gali)\b/i;
  const HEATED_CHALLENGE_PATTERN = /\b(dictator|tanashah|godi media|jumla|scam|ghotala|chor|fake news|fooling|loot liya|propaganda|andhbhakt|bhakt ho kya|bakwas|nonsense|rubbish|bullshit|phenku|pagal|dimag kharab|chup kar|gundaraj|mafiaraj|modi.*(chor|kharab|fail|fraud|dictator|loot|hate|panauti)|yogi.*(gunda|mafia|dictator|kharab|corrupt|hate)|bjp.*(chor|corrupt|fail|hate|loot|gunda))\b/i;
  const DISAGREEMENT_PATTERN = /\b(par|lekin|but|however|kyun nahi|kahan hua|unemployment|berojgari|mehangai|inflation|adani|scam|contested|disagree|opposition says|actual|paper leak|hoti hai kya)\b/i;

  if (intent === "CHIT_CHAT" || intent === "MEMORY") {
    intensityLevel = 0;
    intensityLabel = "CASUAL_FRIEND";
  } else if (DEBATE_MODE_PATTERN.test(lowerQ)) {
    intensityLevel = 4;
    intensityLabel = "EXPLICIT_DEBATE";
  } else if (ABUSE_PATTERN.test(lowerQ) || HEATED_CHALLENGE_PATTERN.test(lowerQ)) {
    intensityLevel = 3;
    intensityLabel = "HEATED_CHALLENGE";
  } else if (INQUIRY_EXPLANATION_PATTERN.test(lowerQ)) {
    // Explanatory inquiry (e.g. "Why do critics call Modi a dictator?") -> Level 1 informational
    intensityLevel = 1;
    intensityLabel = "POLITICAL_DISCUSSION";
  } else if (intent.startsWith("POLITICAL_") || intent === "FACT_CHECK" || isPolitical) {
    if (DISAGREEMENT_PATTERN.test(lowerQ)) {
      intensityLevel = 2;
      intensityLabel = "POLITICAL_DISAGREEMENT";
    } else {
      intensityLevel = 1;
      intensityLabel = "POLITICAL_DISCUSSION";
    }
  } else {
    intensityLevel = 0;
    intensityLabel = "CASUAL_FRIEND";
  }

  // Canonical mode derivation: PERSONA for conversational/chit-chat/memory/fast queries,
  // RESEARCH for deep verification or live breaking/research inquiries.
  // Preserves backward-compatible mode: FAST / SEARCH / DEEP
  const isLiveBreakingOrResearch =
    intent === "POLITICAL_CURRENT" ||
    intent === "CURRENT_EVENTS" ||
    (intent === "FACT_CHECK" && needsLiveSearch) ||
    (LIVE_BREAKING_PATTERN.test(lowerQ) && intent !== "CHIT_CHAT" && intent !== "MEMORY" && intent !== "FACTUAL_INQUIRY");

  if (DEEP_VERIFICATION_PATTERN.test(lowerQ)) {
    mode = "DEEP";
  } else if (isLiveBreakingOrResearch) {
    mode = "SEARCH";
  } else if (opts.mode === "SEARCH" || opts.mode === "DEEP") {
    mode = opts.mode;
  } else {
    mode = "FAST";
  }

  let canonicalMode = (mode === "DEEP" || mode === "SEARCH" || isLiveBreakingOrResearch)
    ? CANONICAL_MODES.RESEARCH
    : CANONICAL_MODES.PERSONA;

  if (opts.canonicalMode) {
    canonicalMode = normalizeConversationMode(opts.canonicalMode, canonicalMode);
  } else if (opts.mode && (opts.mode === CANONICAL_MODES.PERSONA || opts.mode === CANONICAL_MODES.RESEARCH)) {
    canonicalMode = normalizeConversationMode(opts.mode, canonicalMode);
  }

  const routerLatencyMs = Math.round((performance.now() - tStart) * 100) / 100;

  return {
    query: q,
    intent,
    mode,
    canonicalMode,
    isFactual,
    intensityLevel,
    intensityLabel,
    needsRag,
    needsLiveSearch,
    detectedTopic,
    confidence,
    routerLatencyMs,
  };
}

export default {
  routeQuery,
};
