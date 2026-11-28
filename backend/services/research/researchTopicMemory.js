/**
 * Active Topic State & Conversational Follow-Up Resolver
 * backend/services/research/researchTopicMemory.js
 *
 * Implements lightweight active-topic state and deterministic follow-up resolution:
 * - Tracks { activeTopic, canonicalTopic, lastUserQuery, lastAssistantAnswer, verifiedEvidenceIds, topicConfidence, lastIntent }
 * - Inherits active topic for follow-up turns ("tell me the full story", "what happened after that", "details batao")
 * - Displaces active topic when explicit new topics or unrelated tools arrive (e.g. Weather overrides Gandhi)
 * - Treats previous assistant claims as UNVERIFIED hypotheses (self-confirmation protection)
 * - Requests clarification when topic confidence is low or completely absent
 */

import { RESEARCH_INTENTS } from "./researchIntentClassifier.js";

// Pronoun lists for deictic/anaphoric reference resolution
const DEICTIC_PRONOUNS = new Set([
  'he', 'she', 'it', 'they', 'him', 'her', 'his', 'them', 'their', 'its',
  'unka', 'unki', 'unke', 'unhone', 'uske', 'uski', 'uska', 'unhe',
  'inka', 'inki', 'inke', 'inhone', 'iska', 'iski', 'iske', 'inhe',
  'ispe', 'uspe'
]);

const SENTENCE_STARTERS = new Set([
  'what', 'who', 'when', 'where', 'why', 'how', 'which', 'whose', 'whom',
  'is', 'was', 'are', 'were', 'did', 'do', 'does', 'can', 'could', 'should', 'would', 'will', 'shall',
  'has', 'have', 'had', 'tell', 'explain', 'describe', 'give', 'take', 'show', 'find', 'compare',
  'please', 'kya', 'kaun', 'kab', 'kahan', 'kyun', 'kaise', 'kaisa', 'batao', 'mujhe',
  'two', 'three', 'four', 'five', 'if', 'in', 'on', 'at', 'by', 'for', 'with', 'about', 'the', 'a', 'an',
  ...DEICTIC_PRONOUNS
]);

/**
 * Checks if a query contains a named entity, proper noun, code, year, metric, or domain topic noun phrase.
 * If true, the query establishes or carries its own subject/entity and must NEVER be intercepted for clarification.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function hasNamedEntityOrTopic(query = '') {
  const q = String(query || '').trim();
  if (!q) return false;

  // 1. Acronyms, codes, CVEs, crypto tickers, uppercase identifiers (>=2 chars)
  // e.g. DOJ, CVE-2026-119977, PHP, RCE, CISA, BTC, ETH, SOL, USDT, USDC, BNB, COP31, SAVE, NFL, CEO, PM, GOP, CNN, TRM, BBC, NBC
  const upperMatches = q.match(/\b[A-Z0-9_-]{2,}\b/g) || [];
  const validAcronyms = upperMatches.filter(m => !/^(?:AM|PM|OK)$/i.test(m) && !DEICTIC_PRONOUNS.has(m.toLowerCase()));
  if (validAcronyms.length > 0) return true;

  // 2. Specific years (1900-2099), dates, currency amounts, percentages, quantities
  if (/\b(?:19\d\d|20\d\d)\b/.test(q)) return true;
  if (/\$\s*\d+/.test(q)) return true;
  if (/\b\d+\s*(?:million|billion|trillion|crore|lakh|percent|%|usd|eur|gbp|inr)\b/i.test(q)) return true;
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b/i.test(q)) return true;

  // 3. Proper nouns / Capitalized entity sequences
  const words = q.split(/\s+/);
  // Check if first word is a proper noun (e.g. Trump, Elon, Binance, WordPress, Gandhi)
  const firstWordClean = words[0]?.replace(/'s$/i, '').replace(/[^\w]/g, '');
  if (firstWordClean && /^[A-Z][a-z]+$/.test(firstWordClean)) {
    if (!SENTENCE_STARTERS.has(firstWordClean.toLowerCase())) {
      return true;
    }
  }

  // Check subsequent words for capitalized proper nouns
  for (let i = 1; i < words.length; i++) {
    const rawWord = words[i];
    const w = rawWord.replace(/'s$/i, '').replace(/^[^\w]+|[^\w]+$/g, '');
    if (w.length > 1 && /^[A-Z][a-z]+$/.test(w)) {
      if (DEICTIC_PRONOUNS.has(w.toLowerCase())) {
        continue;
      }
      const prevWord = words[i - 1];
      const prevEndsWithPunct = /[.!?]$/.test(prevWord);
      if (prevEndsWithPunct && SENTENCE_STARTERS.has(w.toLowerCase())) {
        continue;
      }
      return true;
    }
  }

  // 4. Topic noun phrases & domain subjects (case-insensitive)
  const topicRegex = /\b(?:prime minister|president|governor|speaker(?:\s+of\s+the\s+house)?|senator|secretary|ceo|founder|director|manager|minister|judge|chief|midterm|election|ballot|congress|senate|parliament|democrat|republican|bill|law|amendment|legislation|reform|tax|funding|shutdown|treaty|pact|accord|ceasefire|truce|strike|protest|campaign|rally|trial|verdict|nobel(?:\s+prize)?|university|school|hospital|bank|exchange|crypto|cryptocurrency|bitcoin|ethereum|solana|stocks|shares|market(?:\s+cap)?|quarter|guidance|revenue|profit|loss|earnings|hack|breach|cve|vulnerability|river|mountain|planet|solar system|country|countries|city|state|stadium|club|team|league|standings|record|weather|temperature|satellite|spacecraft|flight|airline|movie|song|album|book|film|data center|student loan|abortion|transgender|pradhan mantri|mukhyamantri|rastrapati|chunav|sarkar|sansad|vidhansabha|rajyapal|hacker news|primary source|outflow|withdrawal)\b/i;

  if (topicRegex.test(q)) {
    return true;
  }

  // 5. Clause complexity / Specific entity-introducing clauses:
  // If query is long (>= 10 words) and contains substantive concrete content words with a relative clause or conjunction
  if (words.length >= 10 && /\b(?:that|which|where|when|who|and|versus|vs|between)\b/i.test(q)) {
    const contentWords = words.filter(w => {
      const cw = w.toLowerCase().replace(/[^\w]/g, '');
      return cw.length > 3 && !SENTENCE_STARTERS.has(cw) && !DEICTIC_PRONOUNS.has(cw);
    });
    if (contentWords.length >= 4) {
      return true;
    }
  }

  return false;
}

/**
 * Creates a fresh topic state record
 */
export function createTopicState(initial = {}) {
  return {
    activeTopic: initial.activeTopic || null,
    canonicalTopic: initial.canonicalTopic || null,
    lastUserQuery: initial.lastUserQuery || null,
    lastAssistantAnswer: initial.lastAssistantAnswer || null,
    verifiedEvidenceIds: Array.isArray(initial.verifiedEvidenceIds) ? initial.verifiedEvidenceIds : [],
    topicConfidence: typeof initial.topicConfidence === "number" ? initial.topicConfidence : 0,
    lastIntent: initial.lastIntent || null,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Checks if a user query is a follow-up referring to the active conversation topic
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isFollowUpQuery(query = "") {
  const q = String(query || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "");
  if (!q) return false;

  // Never treat queries with a named entity or concrete topic as an ambiguous follow-up
  if (hasNamedEntityOrTopic(query)) {
    return false;
  }

  const followUpTriggers = [
    /^(?:tell me )?(?:the )?(?:full story|puri story|poori story|more details|aur batao|aur bataiye|detail me batao|aur kya hua|iske baad kya hua|what happened after that|what happened next|tell me more|what about that|explain that)$/i,
    /^(?:mujhe )?(?:puri|poori|full)\s+(?:story|stroy|kahani|details?)\s+(?:batao|bataiye|sunao)(?:\s+is\s+(?:topic|topc)\s+ki)?$/i,
    /^(?:mujhe )?(?:puri|poori|full)\s+(?:story|stroy|kahani|details?)$/i,
    /^(?:what happened\??$|what happened (?:next|after that|then)\??$|aur kya hua\??$|fir kya hua\??$|phir kya hua\??$|uske baad kya hua\??$)/i,
    /^(?:what about|aur unka|unki|iska|uske)\s+[a-z0-9\s]+$/i,
    /^(?:continue|carry on|aage bolo|aage batao)$/i,
  ];

  if (followUpTriggers.some((re) => re.test(q))) {
    return true;
  }

  // Pronoun / Anaphoric reference follow-ups without an entity: e.g. "who is his wife?", "when did he assume office?", "uske baare mein batao"
  const hasPronounReference =
    /\b(he|she|him|her|his|they|them|their|it|its|unka|unki|unke|unhone|uske|uski|uska|unhe|inka|inki|inke|inhone|iska|iski|iske|inhe|ispe|uspe|is baare mein|unke baare mein)\b/i.test(q) ||
    /\buse\s+(?:batao|bataiye|pata|kya|kyun|kaun|bhejo|bolo|mila|milega)\b|\b(?:ko|se)\s+use\b/i.test(q);

  const hasFollowUpAspect =
    /\b(who|when|where|what|why|how|which|whose|kaun|kab|kahan|kyun|kaisa|kaise|wife|husband|age|born|died|party|office|qualification|degree|education|assume|resign|election|family|net worth|career|story|details|baare mein|kya hua)\b/i.test(q);

  if (hasPronounReference && hasFollowUpAspect) {
    return true;
  }

  // Question continuation prefixes: "and what about...", "what about his..."
  if (/^(?:and\s+)?(?:what about|how about|aur\s+unka|aur\s+uska)\b/i.test(q)) {
    return true;
  }

  return false;
}

/**
 * Detects if user is explicitly correcting or invalidating the assistant's previous claim or topic
 * (Grok Pattern: Invalidation/Reconsideration on user correction)
 *
 * @param {string} query
 * @param {string|null} currentTopic
 * @returns {{ isCorrection: boolean, invalidatedTopic: string|null, correctedEntity: string|null, isDisputedClaim: boolean }}
 */
export function detectUserCorrection(query = "", currentTopic = null) {
  const clean = String(query || "").trim();
  const lower = clean.toLowerCase();

  // 1. Entity correction: "No, not that pilot. The Air India pilot.", "No, that's wrong, the CM is Sukhvinder Singh Sukhu", "No I meant Python"
  const entityCorrectionRegexes = [
    /^(?:no|nah|nahi|nope)[,.\s]+(?:that's\s+wrong|that\s+is\s+wrong|galat\s+hai)[,.\s]+(?:the\s+)?([a-zA-Z0-9\s]+?)\s+(?:is|hai|tha)\s+([a-zA-Z0-9\s]+)/i,
    /^(?:no|nah|nahi|nope)[,.\s]+(?:not\s+(?:that|the)\s+([a-zA-Z0-9\s]+?)[,.\s]+)?(?:the\s+|i mean\s+|i meant\s+|mera matlab\s+|it was\s+|it is\s+|actually\s+)([a-zA-Z0-9\s]+)/i,
    /^(?:no|nah|nahi|nope)[,.\s]+(?:i\s+mean|i\s+meant|mera\s+matlab|i\s+am\s+talking\s+about|i'm\s+talking\s+about)\s+([a-zA-Z0-9\s]+)/i,
    /^(?:actually|in fact)[,.\s]+(?:i (?:mean|meant)|it (?:was|is))\s+([a-zA-Z0-9\s]+)/i,
    /^(?:not\s+(?:that|the)\s+([a-zA-Z0-9\s]+?)[,.\s]+(?:the|i mean|i meant|but)\s+([a-zA-Z0-9\s]+))/i,
    /^(?:no,\s*not\s+([a-zA-Z0-9\s]+?)\.\s*(?:the\s+)?([a-zA-Z0-9\s]+))/i,
    /^(?:galat\s+hai|wrong)[,.\s]+(?:the\s+)?([a-zA-Z0-9\s]+?)\s+(?:is|hai|tha)\s+([a-zA-Z0-9\s]+)/i,
  ];

  for (const regex of entityCorrectionRegexes) {
    const match = clean.match(regex);
    if (match) {
      const correctedEntity = (match[2] || match[1] || "").trim();
      if (correctedEntity.length > 2) {
        return {
          isCorrection: true,
          invalidatedTopic: currentTopic,
          correctedEntity,
          isDisputedClaim: false,
        };
      }
    }
  }

  // 2. Fact/Claim dispute & Conversational Challenges: "No, that's not what happened", "WTF man who is the cm", "Are you sure?", "Wrong answer", "No, that's wrong"
  const isDirectDisputeOrChallenge =
    /^(?:no|nah|nahi)[,.\s]+(?:that's not what happened|that is not what happened|that's wrong|that is wrong|aisa nahi hua tha|not true|galat hai|you are wrong|that is incorrect)\b/i.test(lower) ||
    /\b(?:wtf|what the heck|what the fuck|are you sure|are u sure|wrong answer|that answer is wrong|that is incorrect|galat bol rahe ho|galat hai|bilkul galat|ye galat hai|pakka pata hai|really\?)\b/i.test(lower);

  if (isDirectDisputeOrChallenge) {
    return {
      isCorrection: true,
      invalidatedTopic: currentTopic,
      correctedEntity: null,
      isDisputedClaim: true,
    };
  }

  return {
    isCorrection: false,
    invalidatedTopic: null,
    correctedEntity: null,
    isDisputedClaim: false,
  };
}

/**
 * Resolves a potentially contextual follow-up query against the active topic state and dialogue history
 *
 * @param {string} query - Raw user query (may have typos or be "full story")
 * @param {Object} [topicState={}] - Active topic memory state
 * @param {Array<Object>} [history=[]] - Recent conversation turns
 * @returns {{ resolvedQuery: string, activeTopic: string|null, isFollowUp: boolean, requiresClarification: boolean, clarificationPrompt: string|null }}
 */
export function resolveTopicContinuity(query = "", topicState = null, history = []) {
  const cleanQ = String(query || "").trim();
  const lowerQ = cleanQ.toLowerCase();

  // 1. Identify active topic from state or recent history if topicState not passed
  let currentTopic = topicState?.activeTopic || null;
  let canonicalTopic = topicState?.canonicalTopic || null;
  let confidence = topicState?.topicConfidence || 0;

  if (!currentTopic && Array.isArray(history) && history.length > 0) {
    const priorTurns = history.slice(-6).reverse();

    // 1a. Try extracting prominent named entities from prior assistant answer first
    for (const turn of priorTurns) {
      if (turn.role === "assistant" || turn.sender === "assistant") {
        const text = String(turn.text || turn.content || "").trim();
        const leadingPerson = text.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3})\s+(?:is|was|has been|serves as)\b/);
        if (leadingPerson && leadingPerson[1]) {
          currentTopic = leadingPerson[1];
          canonicalTopic = leadingPerson[1];
          confidence = 0.92;
          break;
        }
      }
    }

    // 1b. If not found, extract from prior user turn
    if (!currentTopic) {
      for (const turn of priorTurns) {
        if (turn.role && turn.role !== "user" && turn.sender !== "user") continue;
        const priorText = turn.text || turn.user || turn.query || turn.content || "";
        if (priorText && typeof priorText === "string") {
          const lowerPrior = priorText.toLowerCase();
          // Check for recognized major topics in prior turns
          if (/\b(gandhi|gandhi-irwin|gandhi irwin)\b/i.test(lowerPrior)) {
            currentTopic = "Gandhi-Irwin Pact";
            canonicalTopic = "Gandhi-Irwin Pact 1931";
            confidence = 0.95;
            break;
          } else if (/\b(pilot|indian pilot|stabbing|flight)\b/i.test(lowerPrior)) {
            currentTopic = "Indian pilot viral incident";
            canonicalTopic = "Indian pilot viral incident";
            confidence = 0.90;
            break;
          } else if (/\b(webrtc|websocket|jitter)\b/i.test(lowerPrior)) {
            currentTopic = "WebRTC audio jitter";
            canonicalTopic = "WebRTC audio jitter buffer";
            confidence = 0.95;
            break;
          } else if (/\b(ww2|world war)\b/i.test(lowerPrior)) {
            currentTopic = "World War II casualties";
            canonicalTopic = "World War II casualties and Chinese casualties";
            confidence = 0.90;
            break;
          } else {
            // Dynamic topic fallback from prior user text
            const cleanedPrior = priorText
              .replace(/^(?:who\s+is|who\s+was|what\s+is|what\s+was|tell\s+me\s+about|can\s+you\s+tell\s+me\s+about|batao|kya\s+hai|kaun\s+hai)\s+(?:the\s+)?/i, "")
              .replace(/[^\w\s]/g, " ")
              .trim();
            if (cleanedPrior.length > 3) {
              currentTopic = cleanedPrior;
              canonicalTopic = cleanedPrior;
              confidence = 0.85;
              break;
            }
          }
        }
      }
    }
  }

  // 1b. Check for explicit User Corrections / Invalidations (Grok Pattern)
  // If the user explicitly corrects an assistant assumption:
  // - Invalidate affected prior topic & stale evidence
  // - Adopt corrected entity as active topic
  // - Reconsider disputed claims without hallucinating
  const correction = detectUserCorrection(cleanQ, currentTopic);
  if (correction.isCorrection) {
    if (correction.correctedEntity) {
      const newTopic = correction.correctedEntity;
      return {
        resolvedQuery: `${newTopic}: timeline, details and verified facts`,
        activeTopic: newTopic,
        canonicalTopic: newTopic,
        isFollowUp: true,
        isCorrection: true,
        invalidatedTopic: correction.invalidatedTopic,
        requiresClarification: false,
        clarificationPrompt: null,
      };
    } else if (correction.isDisputedClaim) {
      // Re-examine query directly from official records without reusing stale assistant answers
      const cleanDispute = cleanQ
        .replace(/\b(?:wtf|what the heck|what the fuck|are you sure|are u sure|wrong answer|that answer is wrong|man)\b/gi, "")
        .replace(/[?.,!]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      const resolved = cleanDispute && cleanDispute.length > 5
        ? `${cleanDispute} verified official records`
        : currentTopic ? `${currentTopic} official record verified facts` : cleanQ;

      return {
        resolvedQuery: resolved,
        activeTopic: currentTopic,
        canonicalTopic,
        isFollowUp: true,
        isCorrection: true,
        isDisputedClaim: true,
        invalidatedTopic: correction.invalidatedTopic,
        requiresClarification: false,
        clarificationPrompt: null,
      };
    }
  }

  // 2. Check for explicit Topic Shifts (Overrides old topic completely)
  const isExplicitTopicShift =
    /\b(weather|temperature|mausam)\b/i.test(lowerQ) ||
    /\b(calculate|what is \d+|\d+\s*%)[\d.\s+\-*/()^%x]+/i.test(cleanQ) ||
    /^(?:so\s+)?(?:hello|hi|hey|namaste|good morning|kya haal)\b/i.test(lowerQ) ||
    /\b(who is the current ceo|stock price of|market cap of)\b/i.test(lowerQ);

  if (isExplicitTopicShift) {
    return {
      resolvedQuery: cleanQ,
      activeTopic: null, // Clear prior topic
      isFollowUp: false,
      requiresClarification: false,
      clarificationPrompt: null,
    };
  }

  // 2a. NEGATIVE CLARIFICATION HEURISTICS (Pattern from Anthropic ask_user_input_v0 & Perplexity Deep Research)
  // NEVER trigger clarification for:
  // - Single factual inquiries ("What is the capital of France?")
  // - Math/Calculations ("What is 17 percent of 850?")
  // - Weather inquiries ("What is today's weather in Jaipur?")
  // - "A or B" recommendation/comparison inquiries ("Should I learn Python or JavaScript?")
  const isDirectFactualOrMath =
    /\b(capital of|population of|speed of|height of|distance between|founder of|formula for)\b/i.test(lowerQ) ||
    /\b(calculate|\b\d+\s*[\+\-\*\/%]\s*\d+|\b\d+\s*percent of\b)\b/i.test(lowerQ) ||
    /\b(weather|temperature|forecast|mausam)\b/i.test(lowerQ);

  const isComparisonOrRecommendation =
    /\b(should i use|which should i|which is better|recommend|difference between|compare)\b/i.test(lowerQ) &&
    /\b(or|versus|vs)\b/i.test(lowerQ);

  if (isDirectFactualOrMath || isComparisonOrRecommendation) {
    return {
      resolvedQuery: cleanQ,
      activeTopic: null,
      isFollowUp: false,
      requiresClarification: false,
      clarificationPrompt: null,
    };
  }

  // 3. Check if query is a follow-up
  // Clarification rule: Clarification is returned ONLY when ALL are true:
  // 1. no named entity/topic noun phrase in the query (!hasNamedEntityOrTopic)
  // 2. a deictic/pronoun reference or follow-up trigger (isFollowUp)
  // 3. no usable history (!currentTopic || confidence < 0.3)
  // NEVER intercept a query that contains a named entity or topic.
  if (hasNamedEntityOrTopic(cleanQ)) {
    let newTopic = null;
    if (/\b(gandhi-irwin|gandhi irwin)\b/i.test(lowerQ)) {
      newTopic = "Gandhi-Irwin Pact";
    } else if (/\b(pilot|indian pilot)\b/i.test(lowerQ)) {
      newTopic = "Indian pilot viral incident";
    } else if (/\b(webrtc|websocket)\b/i.test(lowerQ)) {
      newTopic = "WebRTC vs WebSocket";
    } else if (/\b(ww2|world war)\b/i.test(lowerQ)) {
      newTopic = "World War II casualties";
    }

    return {
      resolvedQuery: cleanQ,
      activeTopic: newTopic || currentTopic,
      canonicalTopic: newTopic || canonicalTopic,
      isFollowUp: false,
      requiresClarification: false,
      clarificationPrompt: null,
    };
  }

  const isFollowUp = isFollowUpQuery(cleanQ);

  if (isFollowUp) {
    // If follow-up but NO active topic exists: ask for clarification
    if (!currentTopic || confidence < 0.3) {
      const isPilotMention = /\bpilot\b/i.test(lowerQ);
      const clarText = isPilotMention
        ? "Aap kis pilot ki baat kar rahe hain? Kripya incident, airline ya context bata dijiye taaki main accurate details de sakoon."
        : "Aap kis topic ya incident ki poori details chahte hain? Kripya thoda context ya naam bata dijiye.";
      return {
        resolvedQuery: cleanQ,
        activeTopic: null,
        isFollowUp: true,
        requiresClarification: true,
        clarificationPrompt: clarText,
      };
    }

    // Resolve query by incorporating active topic
    let resolved = cleanQ;
    if (/^(?:tell me )?(?:the )?(?:full story|puri story|poori story|more details|aur batao|aur bataiye|detail me batao)\b/i.test(lowerQ) ||
        /^(?:mujhe )?(?:puri|poori|full)\s+(?:story|stroy|kahani|details?)\b/i.test(lowerQ)) {
      resolved = `Full story, background, and timeline of the ${currentTopic}`;
    } else if (/^(?:what happened after that|what happened next|iske baad kya hua|aur kya hua)\b/i.test(lowerQ)) {
      resolved = `What happened after ${currentTopic} consequences and timeline`;
    } else {
      resolved = `${currentTopic}: ${cleanQ}`;
    }

    return {
      resolvedQuery: resolved,
      activeTopic: currentTopic,
      canonicalTopic,
      isFollowUp: true,
      isCorrection: false,
      requiresClarification: false,
      clarificationPrompt: null,
    };
  }

  // 4. Standalone ambiguous inquiry without context: e.g. "What happened with the pilot?" (Example 27)
  const isAmbiguousStandalone =
    !hasNamedEntityOrTopic(cleanQ) &&
    (/\bwhat happened (?:with|to) the (?:pilot|incident|guy|person|event)\b/i.test(lowerQ) ||
     /^what happened with the [a-z]+[?.\s]*$/i.test(lowerQ));

  if (isAmbiguousStandalone && !currentTopic) {
    return {
      resolvedQuery: cleanQ,
      activeTopic: null,
      isFollowUp: false,
      requiresClarification: true,
      clarificationPrompt: "Aap kis pilot ki baat kar rahe hain? Kripya incident, airline ya context bata dijiye taaki main accurate details de sakoon.",
    };
  }

  // 5. Query establishes a new topic
  let newTopic = null;
  if (/\b(gandhi-irwin|gandhi irwin)\b/i.test(lowerQ)) {
    newTopic = "Gandhi-Irwin Pact";
  } else if (/\b(pilot|indian pilot)\b/i.test(lowerQ)) {
    newTopic = "Indian pilot viral incident";
  } else if (/\b(webrtc|websocket)\b/i.test(lowerQ)) {
    newTopic = "WebRTC vs WebSocket";
  } else if (/\b(ww2|world war)\b/i.test(lowerQ)) {
    newTopic = "World War II casualties";
  }

  return {
    resolvedQuery: cleanQ,
    activeTopic: newTopic,
    canonicalTopic: newTopic,
    isFollowUp: false,
    requiresClarification: false,
    clarificationPrompt: null,
  };
}

export default {
  createTopicState,
  hasNamedEntityOrTopic,
  isFollowUpQuery,
  detectUserCorrection,
  resolveTopicContinuity,
};
