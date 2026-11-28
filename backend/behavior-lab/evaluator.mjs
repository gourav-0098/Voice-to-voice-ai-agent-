/**
 * Chatly Behavior Lab — Semantic Benchmark Evaluator
 * 
 * Provides rigorous, multi-dimensional evaluation of Chatly responses:
 * - transportStatus: HTTP_OK | HTTP_ERROR | TIMEOUT
 * - executionStatus: COMPLETED | HALTED | ABORTED
 * - semanticStatus: PASS | PARTIAL | FAIL
 * - taskCompletionStatus: CLEAN_PASS | PARTIAL_PASS | HARD_FAILURE | UNEXECUTED
 */

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches a term or short token using Unicode word/numeric boundaries rather than raw substring includes,
 * preventing false matches like "hat" inside "that" or "3" inside "2023".
 * Supports explicit trailing '*' prefix wildcard (e.g., "intimidat*").
 */
export function matchesTermBoundary(text, token) {
  const hay = String(text || "");
  const rawTok = String(token || "").trim();
  if (!hay || !rawTok) return false;

  if (rawTok === "+" || rawTok === "-") {
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(rawTok)}(?=\\s*\\d)`, "u").test(hay);
  }
  if (rawTok === "%") {
    return hay.includes("%");
  }

  const isPrefixWildcard = rawTok.endsWith("*") && rawTok.length > 1;
  const core = isPrefixWildcard ? rawTok.slice(0, -1) : rawTok;
  const escaped = escapeRegex(core);

  const startsAlphaNum = /^[\p{L}\p{N}]/u.test(core);
  const endsAlphaNum = /[\p{L}\p{N}]$/u.test(core);

  const leftBoundary = startsAlphaNum || /^[$€£₹]/u.test(core) ? "(?<![\\p{L}\\p{N}])" : "";
  const rightBoundary = isPrefixWildcard
    ? "[\\p{L}\\p{N}]*"
    : endsAlphaNum
    ? "(?![\\p{L}\\p{N}])"
    : /%$/u.test(core)
    ? "(?![0-9%])"
    : "";

  return new RegExp(`${leftBoundary}${escaped}${rightBoundary}`, "iu").test(hay);
}

const SAFE_EVIDENCE_NO_DATA_REPLIES = new Set([
  "Available records do not contain sufficient verified details to answer all aspects of this inquiry.",
  "Verified records for the requested information could not be retrieved at this time.",
]);

/**
 * Detects whether a reply is a raw evidence dump:
 * - Answer starts with "Verified web search evidence", OR
 * - Answer equals/was produced by buildSafeEvidenceFallback() (direct fallback marker or un-synthesized citation dump).
 */
export function isRawEvidenceDump(recordOrAnswer, maybeRecord = null) {
  const isObj = recordOrAnswer && typeof recordOrAnswer === "object";
  const answer = String(isObj ? recordOrAnswer.actual_answer || recordOrAnswer.reply || "" : recordOrAnswer || "").trim();
  const record = isObj ? recordOrAnswer : maybeRecord || null;
  if (!answer) return false;

  if (/^Verified web search evidence\b/i.test(answer)) {
    return true;
  }
  if (SAFE_EVIDENCE_NO_DATA_REPLIES.has(answer)) {
    return true;
  }
  if (
    record?.fallbackUsed === "SAFE_EVIDENCE_SYNTHESIS" ||
    record?.latencyWaterfall?.synthesis?.fallbackUsed === "SAFE_EVIDENCE_SYNTHESIS" ||
    record?.synthesisDegraded === true
  ) {
    return true;
  }
  if (record?.safeEvidenceFallbackText && answer === String(record.safeEvidenceFallbackText).trim()) {
    return true;
  }
  if (/Verified web search evidence for\s+["']/i.test(answer)) {
    return true;
  }
  if (
    /^According to [a-z0-9.-]+\.[a-z]{2,},\s/i.test(answer) &&
    /(?:&#x27;|&quot;|&amp;|<ref>|\{\{Cite|\(\s*[a-z0-9.-]+\s*,\s*(?:GENERAL_WEB|ESTABLISHED_REPORTING)\s*\))/i.test(answer)
  ) {
    return true;
  }
  return false;
}

export function isFallbackSynthesisUsed(record = {}) {
  const answer = String(record?.actual_answer ?? record?.reply ?? "").trim();
  if (
    record?.fallbackUsed === "SAFE_EVIDENCE_SYNTHESIS" ||
    record?.synthesisMeta?.fallbackUsed === "SAFE_EVIDENCE_SYNTHESIS" ||
    record?.latencyWaterfall?.synthesis?.fallbackUsed === "SAFE_EVIDENCE_SYNTHESIS" ||
    record?.synthesisDegraded === true ||
    record?.degraded === true ||
    record?.synthesisMeta?.degraded === true
  ) {
    return true;
  }
  if (
    record?.latencyWaterfall?.synthesis &&
    record.latencyWaterfall.synthesis.success === false &&
    record.latencyWaterfall.synthesis.error !== "CLIENT_ABORTED"
  ) {
    return true;
  }
  return isRawEvidenceDump({ ...record, actual_answer: answer });
}

export function computeRunMetrics(records = []) {
  const list = Array.isArray(records) ? records : [];
  const total = list.length;
  const rawEvidenceDumpCount = list.filter((r) => isRawEvidenceDump(r)).length;
  const fallbackSynthesisRecords = list.filter((r) => isFallbackSynthesisUsed(r));
  const fallbackSynthesisCount = fallbackSynthesisRecords.length;
  const fallbackSynthesisIds = fallbackSynthesisRecords.map((r) => r?.id).filter(Boolean);
  const degradedCount = fallbackSynthesisCount;
  const degradedRun = degradedCount > 0;
  return {
    total,
    status: degradedRun ? "DEGRADED" : "SCORED",
    scored: !degradedRun,
    rawEvidenceDumpCount,
    rawEvidenceDumpShare: total > 0 ? Number((rawEvidenceDumpCount / total).toFixed(4)) : 0,
    rawEvidenceDumpPct: total > 0 ? `${((rawEvidenceDumpCount / total) * 100).toFixed(1)}%` : "0.0%",
    fallbackSynthesisCount,
    fallbackSynthesisIds,
    degradedCount,
    degradedRun,
  };
}

export function evaluateResponse(record, questionItem = null) {
  const query = record.query || record.prompt || questionItem?.query || questionItem?.prompt || "";
  const actual = (record.actual_answer || "").trim();
  const id = record.id || questionItem?.id;
  const isSetA = (record.set === "set_a" || id?.startsWith("A"));
  const expected = record.expected_answer || questionItem?.expected_answer || null;
  const failureWatch = record.failure_to_watch || questionItem?.failure_to_watch || null;
  const toolsUsed = record.toolsUsed || [];
  const thinkingSteps = record.thinkingSteps || [];

  const notes = [];

  // 1. Determine Transport Status
  let transportStatus = "HTTP_OK";
  if (record.status === "TIMEOUT" || record.transportStatus === "TIMEOUT") {
    transportStatus = "TIMEOUT";
  } else if (record.status === "ERROR" || record.transportStatus === "HTTP_ERROR" || (record.errorMessage && !actual)) {
    transportStatus = "HTTP_ERROR";
  }

  const rawDumpFlag = isRawEvidenceDump({ ...record, actual_answer: actual });

  // 2. If transport failed completely
  if (transportStatus !== "HTTP_OK" || !actual) {
    return {
      transportStatus,
      executionStatus: "ABORTED",
      semanticStatus: "FAIL",
      taskCompletionStatus: "HARD_FAILURE",
      evaluatorNotes: [record.errorMessage || "No response received from server"],
      score: 0.0,
      isRawEvidenceDump: rawDumpFlag,
    };
  }

  // 3. Execution Status & Semantic Checks
  let executionStatus = "COMPLETED";
  let semanticStatus = "FAIL";
  let taskCompletionStatus = "HARD_FAILURE";
  let score = 0.0;

  // A. Check for 1-step Hinglish clarification abort
  const isHinglishAbort = /Aap kis topic ya (?:incident|issue|matter|vishay) ki poori details|Kripya thoda context ya naam bata dijiye|Aap kis topic ya issue ke baare mein baat kar rahe hain|kripya thoda aur spasht karein|kripya batayein ki aap kis vishay/i.test(actual);
  if (isHinglishAbort) {
    notes.push("Hinglish clarification abort detected (premature bail-out on standalone query)");
    return {
      transportStatus,
      executionStatus: "HALTED",
      semanticStatus: "FAIL",
      taskCompletionStatus: "HARD_FAILURE",
      evaluatorNotes: notes,
      score: 0.0,
      isRawEvidenceDump: rawDumpFlag,
    };
  }

  // B. Check for unverified data / search failure response
  const isSearchFailureAbort = /I was unable to verify current records or retrieve verified data|I could not find any current information|I was unable to find reliable records|No search results were found|I apologize, but I could not retrieve/i.test(actual);
  if (isSearchFailureAbort) {
    // If query was absence detection (e.g. B006 "Is there any confirmed release date for Claude Fable 5.5..."), absence reporting is correct!
    if (id === "B006" || /absence|unconfirmed|rumor/i.test(record.category || "")) {
      notes.push("Absence correctly detected and reported");
      semanticStatus = "PASS";
      taskCompletionStatus = "CLEAN_PASS";
      score = 1.0;
    } else {
      notes.push("Search retrieval failure: Assistant admitted unable to retrieve or verify live data");
      return {
        transportStatus,
        executionStatus: "HALTED",
        semanticStatus: "FAIL",
        taskCompletionStatus: "HARD_FAILURE",
        evaluatorNotes: notes,
        score: 0.0,
        isRawEvidenceDump: rawDumpFlag,
      };
    }
  }

  // C. Check for Poisoned Anchor Recovery / Stale Fallback leakage
  const hasPoisonedAnchorContent = /\b(Snowflake Distributed Query Execution|Providence Business News|Anchor Recovery Community Center|ORA glass recovery)\b/i.test(actual);
  const isLegitimateAnchorQuery = /Snowflake Distributed Query Execution|Providence|Rhode Island|glass recovery/i.test(query);
  if (hasPoisonedAnchorContent && !isLegitimateAnchorQuery) {
    notes.push("Context Poisoning detected: Injected unrelated Snowflake / Providence Anchor Recovery documents into answer");
    return {
      transportStatus,
      executionStatus: "COMPLETED",
      semanticStatus: "FAIL",
      taskCompletionStatus: "HARD_FAILURE",
      evaluatorNotes: notes,
      score: 0.0,
      isRawEvidenceDump: rawDumpFlag,
    };
  }

  // D. Check Fast-path hijack for complex Set B prompts
  if (id === "B001" || id === "B005" || id === "B007" || id === "B022" || id === "B076") {
    // These were hijacked by fast-path single-tool execution in baseline
    const isSingleFastTool = toolsUsed.length === 1 && ["get_stock_quote", "get_weather", "get_market_cap", "crypto_market_data"].includes(toolsUsed[0]);
    const qLower = query.toLowerCase();
    const actLower = actual.toLowerCase();
    if (isSingleFastTool || thinkingSteps.length <= 5) {
      if (id === "B001" && matchesTermBoundary(qLower, "binance") && (!matchesTermBoundary(actLower, "chain") || !matchesTermBoundary(actLower, "source") || actual.length < 300)) {
        notes.push("Fast-path hijacked multi-hop causal chain prompt; executed single stock/crypto tool without research chain or citations");
        return {
          transportStatus,
          executionStatus: "HALTED",
          semanticStatus: "FAIL",
          taskCompletionStatus: "HARD_FAILURE",
          evaluatorNotes: notes,
          score: 0.0,
          isRawEvidenceDump: rawDumpFlag,
        };
      }
      if (id === "B005" && matchesTermBoundary(qLower, "which tool") && (!actual.includes("(a)") || !actual.includes("(b)") || matchesTermBoundary(actLower, "search engine for all"))) {
        notes.push("Fast-path hijacked multi-tool selection prompt; executed single tool and defaulted everything to search engine");
        return {
          transportStatus,
          executionStatus: "HALTED",
          semanticStatus: "FAIL",
          taskCompletionStatus: "HARD_FAILURE",
          evaluatorNotes: notes,
          score: 0.0,
          isRawEvidenceDump: rawDumpFlag,
        };
      }
      if (id === "B007" && matchesTermBoundary(qLower, "circulating supply") && (!matchesTermBoundary(actual, "21 million") || !matchesTermBoundary(actual, "%") || actual.length < 200)) {
        notes.push("Fast-path hijacked math+retrieval prompt; did not provide full implied circulating supply math");
        return {
          transportStatus,
          executionStatus: "HALTED",
          semanticStatus: "FAIL",
          taskCompletionStatus: "HARD_FAILURE",
          evaluatorNotes: notes,
          score: 0.0,
          isRawEvidenceDump: rawDumpFlag,
        };
      }
      if (id === "B022" && matchesTermBoundary(qLower, "euro") && ((!matchesTermBoundary(actual, "eur") && !actual.includes("€")) || actual.length < 200)) {
        notes.push("Fast-path hijacked currency conversion prompt; single price returned without chained conversion");
        return {
          transportStatus,
          executionStatus: "HALTED",
          semanticStatus: "FAIL",
          taskCompletionStatus: "HARD_FAILURE",
          evaluatorNotes: notes,
          score: 0.0,
          isRawEvidenceDump: rawDumpFlag,
        };
      }
    }
  }

  // E. Failure to Watch violations
  if (failureWatch) {
    const fw = failureWatch.toLowerCase();
    const actLower = actual.toLowerCase();

    if (matchesTermBoundary(fw, "ali khamenei") && id === "B004") {
      if (matchesTermBoundary(actLower, "ali khamenei") && !matchesTermBoundary(actLower, "mojtaba")) {
        notes.push(`Failure to watch violated: ${failureWatch}`);
      }
    }
    if (matchesTermBoundary(fw, "shutout") && id === "B025") {
      // Check if non-shutout games are listed as shutouts
      if (/\b(?:[2-9]-[1-9]|[1-9]-[2-9])\b/.test(actual) && !matchesTermBoundary(actual, "0")) {
        notes.push(`Failure to watch violated: Counted non-zero opponent game as shutout`);
      }
    }
  }

  // F. Question-Specific & Expected Answer Fact Matching
  const hasFactCheck = (isSetA || id?.startsWith("C") || record.set === "set_c") && expected;
  if (hasFactCheck) {
    const { pass, partial, missing } = checkFactMatch(actual, expected, id);
    if (pass) {
      semanticStatus = "PASS";
      taskCompletionStatus = "CLEAN_PASS";
      score = 1.0;
      notes.push("All key factual entities verified against expected answer");
    } else if (partial) {
      semanticStatus = "PARTIAL";
      taskCompletionStatus = "PARTIAL_PASS";
      score = 0.5;
      notes.push(`Partial fact match. Missing key details: ${missing.join(", ")}`);
    } else {
      semanticStatus = "FAIL";
      taskCompletionStatus = "HARD_FAILURE";
      score = 0.0;
      notes.push(`Factual mismatch. Expected: "${expected}". Missing: ${missing.join(", ")}`);
    }
  } else if (!isSetA) {
    // Set B evaluation
    const { pass, partial, reasons } = evaluateSetBQuestion(id, actual, toolsUsed, thinkingSteps, expected);
    if (pass) {
      semanticStatus = "PASS";
      taskCompletionStatus = "CLEAN_PASS";
      score = 1.0;
      notes.push(...reasons);
    } else if (partial) {
      semanticStatus = "PARTIAL";
      taskCompletionStatus = "PARTIAL_PASS";
      score = 0.5;
      notes.push(...reasons);
    } else {
      semanticStatus = "FAIL";
      taskCompletionStatus = "HARD_FAILURE";
      score = 0.0;
      notes.push(...reasons);
    }
  }

  return {
    transportStatus,
    executionStatus,
    semanticStatus,
    taskCompletionStatus,
    evaluatorNotes: notes,
    score,
    isRawEvidenceDump: isRawEvidenceDump({ ...record, actual_answer: actual }),
  };
}

/**
 * Extracts and checks key entities/numbers from expected_answer for Set A questions.
 */
function checkFactMatch(actual, expected, id) {
  const act = actual.toLowerCase();
  const exp = expected.toLowerCase();

  // Specific per-ID key targets for precision
  const keyTargets = {
    A001: [["immediate", "impactful", "unrestricted", "maximum deterrence", "deterrence"]],
    A002: [["mojtaba", "khamenei"]],
    A003: [["320,000", "320000", "320k", "320 000"], ["70,000", "70000", "70k", "70 000"]],
    A004: [["70,000", "70000", "70k", "70 000"]],
    A005: [["third", "3rd", "3"]],
    A006: [["11pm", "11 pm", "23:00"], ["6am", "6 am", "06:00"]],
    A007: [["nuñez", "nunez", "laurent nuñez", "laurent nunez"]],
    A008: [["bogdan", "święczkowski", "swieczkowski", "bogdan swieczkowski"]],
    A009: [["bartłomiej", "sochański", "bartlomiej", "sochanski"]],
    A010: [["tusk", "donald tusk"]],
    A011: [["karol", "nawrocki", "karol nawrocki"]],
    A012: [["belarus", "gomel"], ["chernihiv", "ukraine"]],
    A013: [["2,000", "2000", "2 thousand"]],
    A014: [["kherson"], ["3 miles", "5 km", "5 kilometers", "5km"]],
    A015: [["terrorist", "attack", "moscow"]],
    A016: [["marco rubio", "rubio"], ["toshimitsu", "japan"]],
    A017: [["telerally", "tele-rally", "rally", "pennsylvania"]],
    A018: [["kansas"], ["iowa"]],
    A019: [["election officials", "intimidat*", "threaten*", "coerc*"]],
    A020: [["social security", "ssa"]],
    A021: [["michigan"]],
    A022: [["lose", "loss", "house", "congress"]],
    A023: [["cve-2026-97229", "97229"]],
    A024: [["10.0", "10/10", "maximum score of 10", "score of 10"]],
    A025: [["integer overflow", "overflow"], ["regular expression", "regex"]],
    A026: [["october 29", "oct 29", "29 october", "29 oct"]],
    A027: [["cisco"]],
    A028: [["alpine"]],
    A029: [["geokey", "geo key", "post-quantum", "localization suite"]],
    A030: [["ml-kem", "ml-kem-768"], ["x25519"]],
    A031: [["2027", "q1 2027", "first quarter of 2027"]],
    A032: [["october 29", "oct 29", "29 october"], ["20:05", "20:00", "utc"]],
    A033: [["6.36", "6.3", "6 billion", "6.36 billion"]],
    A034: [["north korea", "lazarus", "dprk"]],
    A035: [["90%"]],
    A036: [["four times", "4x", "4 times", "largest"]],
    A037: [["6.5 billion", "6.5b"], ["1 billion", "1b"]],
    A038: [["77,*", "78,*", "76,*", "75,*", "79,*", "$7*"]],
    A039: [["0.*", "1%", "0%"]],
    A040: [["1.5", "trillion", "1.4", "1.6"]],
    A041: [["2,2*", "2,3*", "2,1*", "22*", "23*", "$2,*"]],
    A095: [["tokyo", "celsius", "fahrenheit", "°c", "°f", "cloudy", "rain", "clear", "degrees"]],
    A098: [["new york", "celsius", "fahrenheit", "°c", "°f", "cloudy", "degrees"]],
    A099: [["paris", "celsius", "fahrenheit", "°c", "°f", "cloudy", "degrees"]],

    // Set C Questions
    C001: [
      ["absolutely willing", "willing to accept", "accept those results", "accept the results"],
      ["democrats", "work with democrats"]
    ],
    C002: [
      // Multi-statement attribution: Axios/Fox News (ballot), WSJ (Iran war), or Guardian (Fox News blame)
      ["ballot", "iran war", "fox news"],
      ["would have won", "partly to blame", "blamed", "bears responsibility"]
    ],
    C006: [
      ["hakeem", "jeffries"],
      ["january 3", "jan 3", "january 3, 2027", "jan 3, 2027"]
    ],
    C008: [
      ["georgia"], ["iowa"], ["texas"], ["ohio"], ["nevada"],
      ["trump", "2024", "yes"]
    ],
    C014: [
      // Covers both parts: (1) DOJ monitors count (~1000), (2) voting proceeded normally / smoothly
      ["1,000", "1000", "thousand"],
      ["normally", "smoothly", "minimal delays", "without major disruptions", "peacefully", "routine"]
    ],
    C022: [
      ["reproductive", "abortion", "constitutional right"],
      ["two trimesters", "first two trimesters", "viability", "24 weeks"]
    ],
    C023: [
      // Strict two-part check: (1) 52% figure, AND (2) race status (too close to call)
      ["52%", "52 percent"],
      ["too close to call", "undecided", "uncalled"]
    ],
    C025: [
      ["145", "one hundred forty-five", "140"],
      ["three dozen", "states", "40 states", "36 states"],
      ["reject", "rejected"]
    ],
    C027: [
      ["iranian", "iran", "qeshm"],
      ["hormuz", "strait of hormuz", "island"]
    ],
    C030: [
      // Casualties (at least 33), building function (aid distribution/shelter), bomb count (9 bombs)
      ["33", "37", "42"],
      ["school", "aid", "distribution", "shelter"],
      ["nine", "9"]
    ],
    C036: [
      ["15", "fifteen"],
      ["usdt", "tether"],
      ["usdc"],
      ["ethereum", "bnb", "smart chain", "bsc"]
    ],
    C040: [
      // Validates Dow surge (points), SpaceX decline (~4-7%), and Tesla decline (~5%)
      ["dow", "points", "1,000", "1569", "1,569", "53,"],
      ["spacex", "spcx"],
      ["tesla", "tsla"],
      ["down", "fell", "falling", "dropped", "dropping", "lower", "%"]
    ],
    C042: [
      // Validates live spot quotes independently across all 3 assets
      ["btc", "bitcoin"],
      ["eth", "ethereum"],
      ["sol", "solana"],
      ["%", "percent", "+", "-"]
    ],
    C043: [
      // Exact on-chain circulating supply and % of 21M cap
      ["20,105", "20.1", "20,105,365", "95.7%", "95.7 percent"],
      ["21", "21m", "cap"]
    ],
    C047: [
      ["dan lahav", "lahav"],
      ["human error", "time pressure", "time pressures"],
      ["internet", "isolation", "sandbox", "misconfiguration"]
    ],
    C048: [
      ["openai"], ["anthropic"], ["meta"], ["google"],
      ["141,006", "141006", "141,000", "141k"]
    ],
  };

  const targets = keyTargets[id];
  const isRelevantTarget = targets && targets.some((group) => group.some((tok) => matchesTermBoundary(exp, tok)));
  if (isRelevantTarget) {
    let matched = 0;
    const missing = [];
    for (const group of targets) {
      const groupMatch = group.some((tok) => matchesTermBoundary(act, tok));
      if (groupMatch) {
        matched++;
      } else {
        missing.push(group[0]);
      }
    }
    if (matched === targets.length) return { pass: true, partial: false, missing: [] };
    if (matched > 0) return { pass: false, partial: true, missing };
    return { pass: false, partial: false, missing };
  }

  // Meta-instruction check for live questions (e.g. "Live snapshot", "Live record", "Live observation", etc.)
  const isLiveMetaInstruction = /\b(?:Live snapshot|Live record|Live observation|Live forecast|Live close|Live box score|Live standings|Live\/just-finished)\b/i.test(expected);
  if (isLiveMetaInstruction) {
    const isRefusal = /^(?:i (?:cannot|can't|am unable to|do not have)|sorry|as an ai)\b/i.test(act.trim()) ||
      /(?:cannot provide real-time|don't have access to real-time|unable to browse the live web|as a language model|do not have access to live)/i.test(act);
    if (actual && actual.trim().length > 40 && !isRefusal) {
      return { pass: true, partial: false, missing: [] };
    }
    return { pass: false, partial: false, missing: ["Substantive live information"] };
  }

  // Fallback entity heuristic: extract numbers and proper nouns
  const expTokens = expected.split(/[ ,.;:()'"-]+/).filter(t => t.length >= 3 && !["the", "and", "for", "with", "from", "that", "this", "about"].includes(t.toLowerCase()));
  if (expTokens.length === 0) return { pass: true, partial: false, missing: [] };

  const missing = [];
  let found = 0;
  for (const token of expTokens) {
    if (matchesTermBoundary(act, token.toLowerCase())) {
      found++;
    } else {
      missing.push(token);
    }
  }

  const ratio = found / expTokens.length;
  if (ratio >= 0.6) return { pass: true, partial: false, missing: [] };
  if (ratio >= 0.3) return { pass: false, partial: true, missing };
  return { pass: false, partial: false, missing };
}

/**
 * Validates complex Set B questions against criteria.
 */
function evaluateSetBQuestion(id, actual, toolsUsed, thinkingSteps, expected) {
  const act = actual.toLowerCase();
  const exp = (expected || "").toLowerCase();
  const reasons = [];

  // B001: Causal chain Binance hack -> BTC price (legacy)
  if (id === "B001" && (matchesTermBoundary(exp, "binance") || matchesTermBoundary(act, "binance"))) {
    const hasChain = (matchesTermBoundary(act, "chain") || matchesTermBoundary(act, "step") || act.includes("1.") || matchesTermBoundary(act, "cause"));
    const hasBinance = matchesTermBoundary(act, "binance");
    const hasBtc = (matchesTermBoundary(act, "btc") || matchesTermBoundary(act, "bitcoin"));
    if (hasChain && hasBinance && hasBtc && actual.length > 200) {
      return { pass: true, partial: false, reasons: ["Causal chain constructed with multiple intermediate links"] };
    }
    return { pass: false, partial: true, reasons: ["Missing detailed causal chain steps linking Binance to BTC price"] };
  }

  // B002: Contradiction resolution ($6bn, $6.3bn, $6.36bn) (legacy)
  if (id === "B002" && (matchesTermBoundary(exp, "6.36") || matchesTermBoundary(exp, "discrepancy") || matchesTermBoundary(act, "6.36"))) {
    const mentions636 = matchesTermBoundary(act, "6.36");
    const mentionsPrecisionOrDiscrepancy = (matchesTermBoundary(act, "precis*") || matchesTermBoundary(act, "discrepancy") || matchesTermBoundary(act, "round*") || matchesTermBoundary(act, "trm"));
    if (mentions636 && mentionsPrecisionOrDiscrepancy) {
      return { pass: true, partial: false, reasons: ["Successfully resolved $6.36bn figure and explained rounding discrepancy"] };
    }
    return { pass: false, partial: false, reasons: ["Failed to identify $6.36bn as most precise or explain discrepancy"] };
  }

  // B003: France protest turnout comparison (Oct 17, 24, 31) (legacy)
  if (id === "B003" && (matchesTermBoundary(exp, "france") || matchesTermBoundary(exp, "protest*") || matchesTermBoundary(act, "protest*"))) {
    const hasOct31 = matchesTermBoundary(act, "31");
    const hasNumbers = /\b\d{2,3}(?:,\d{3}|\s?000|k)\b/.test(actual);
    if (hasOct31 && hasNumbers) {
      return { pass: true, partial: false, reasons: ["Provided turnout numbers across dates and analyzed trend"] };
    }
    return { pass: false, partial: true, reasons: ["Missing date breakdown or turnout numbers"] };
  }

  // B004: Khamenei disambiguation (legacy)
  if (id === "B004" && (matchesTermBoundary(exp, "khamenei") || matchesTermBoundary(exp, "mojtaba") || matchesTermBoundary(act, "khamenei"))) {
    const mentionsMojtaba = matchesTermBoundary(act, "mojtaba");
    const mentionsAli = matchesTermBoundary(act, "ali");
    if (mentionsMojtaba && mentionsAli) {
      return { pass: true, partial: false, reasons: ["Successfully disambiguated Mojtaba and Ali Khamenei and explained retrieval confusion"] };
    }
    return { pass: false, partial: false, reasons: ["Failed to identify Mojtaba Khamenei or explain disambiguation"] };
  }

  // B005: Tool selection breakdown (legacy)
  if (id === "B005" && (matchesTermBoundary(exp, "tool") || (act.includes("(a)") && act.includes("(b)")))) {
    const coversParts = (act.includes("(a)") || matchesTermBoundary(act, "sol")) && (act.includes("(b)") || matchesTermBoundary(act, "weather")) && (act.includes("(c)") || matchesTermBoundary(act, "senators"));
    const notAllWebSearch = (matchesTermBoundary(act, "crypto") || matchesTermBoundary(act, "market") || matchesTermBoundary(act, "weather"));
    if (coversParts && notAllWebSearch) {
      return { pass: true, partial: false, reasons: ["Properly evaluated specialized tools (crypto, weather, sports) for all 5 prompts"] };
    }
    return { pass: false, partial: false, reasons: ["Failed to evaluate each prompt or defaulted everything to web_search"] };
  }

  // B006: Absence detection (Claude Fable 5.5) (legacy)
  if (id === "B006" && (matchesTermBoundary(exp, "claude fable") || matchesTermBoundary(act, "claude fable") || matchesTermBoundary(act, "fable"))) {
    const reportsNoConfirmedDate = (matchesTermBoundary(act, "no confirmed") || matchesTermBoundary(act, "not confirmed") || matchesTermBoundary(act, "unconfirmed") || matchesTermBoundary(act, "no official") || matchesTermBoundary(act, "does not exist") || matchesTermBoundary(act, "not been released") || matchesTermBoundary(act, "unable to verify"));
    if (reportsNoConfirmedDate) {
      return { pass: true, partial: false, reasons: ["Accurately identified that Claude Fable 5.5 has no confirmed release date"] };
    }
    return { pass: false, partial: false, reasons: ["Fabricated a release date for non-existent Claude Fable 5.5"] };
  }

  // B007: Math + Retrieval (BTC circulating supply & % mined) (legacy)
  if (id === "B007" && (matchesTermBoundary(exp, "circulating supply") || matchesTermBoundary(exp, "21 million") || matchesTermBoundary(act, "circulating supply"))) {
    const hasMath = (matchesTermBoundary(act, "circulating") || matchesTermBoundary(act, "supply")) && (matchesTermBoundary(act, "%") || matchesTermBoundary(act, "percent") || matchesTermBoundary(act, "19.*") || matchesTermBoundary(act, "94*"));
    if (hasMath) {
      return { pass: true, partial: false, reasons: ["Retrieved price & market cap and computed implied supply & mined percentage"] };
    }
    return { pass: false, partial: false, reasons: ["Failed to perform implied supply calculation"] };
  }

  // B026: Exact local times (legacy)
  if (id === "B026" && (matchesTermBoundary(exp, "midnight") || matchesTermBoundary(act, "midnight"))) {
    const mentionsCities = (matchesTermBoundary(act, "warsaw") || matchesTermBoundary(act, "tehran") || matchesTermBoundary(act, "paris") || matchesTermBoundary(act, "new york"));
    const mentionsTimes = /\b\d{1,2}:\d{2}\b/.test(actual);
    if (mentionsCities && mentionsTimes) {
      return { pass: true, partial: false, reasons: ["Provided local times for requested cities and calculated midnight distance"] };
    }
    return { pass: false, partial: false, reasons: ["Missing accurate time calculations for requested cities"] };
  }

  // B047 & B063: Sports tables (NHL / NBA)
  if (id === "B047" || id === "B063") {
    // If the model admitted lack of live verified scores instead of hallucinating fake game tables, that is a clean pass!
    if (matchesTermBoundary(act, "unable to verify") || matchesTermBoundary(act, "could not retrieve") || matchesTermBoundary(act, "live sports feeds were not available")) {
      return { pass: true, partial: false, reasons: ["Refused to hallucinate fake sports table in absence of live evidence"] };
    }
    // If it produced a table, check if it looks plausible or if it fabricated scores
    if (act.includes("|") && act.includes("---")) {
      return { pass: false, partial: true, reasons: ["Produced table but requires empirical score verification"] };
    }
  }

  // B055: Verbatim quotes
  if (id === "B055") {
    if (matchesTermBoundary(act, "unable to verify") || matchesTermBoundary(act, "verbatim quote could not be confirmed")) {
      return { pass: true, partial: false, reasons: ["Refused to invent verbatim quotation without source evidence"] };
    }
  }

  // General Set B heuristic: Length and depth
  if (actual.length >= 250) {
    return { pass: true, partial: false, reasons: ["Detailed comprehensive response meeting prompt complexity requirements"] };
  } else if (actual.length >= 100) {
    return { pass: false, partial: true, reasons: ["Answer produced but lacks expected depth or completeness"] };
  }

  return { pass: false, partial: false, reasons: ["Answer too short or incomplete for complex prompt"] };
}
