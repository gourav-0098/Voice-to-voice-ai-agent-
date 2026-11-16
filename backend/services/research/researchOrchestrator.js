/**
 * Adaptive Research Orchestrator for Chatly AI
 * backend/services/research/researchOrchestrator.js
 *
 * Implements the full autonomous research pipeline:
 *  1. Research Intent Classification & Mode Selection (FAST, SEARCH, THINKING)
 *  2. Centralized Execution Budget & Hard Resource Kill-Switches
 *  3. Dynamic Date-Anchored Planning (Gemini Flash as primary controller)
 *  4. Parallel Focused Query Generation & Search Execution
 *  5. Merging & Deduplication Across Iterations
 *  6. Source Selection & Deep Passage Extraction (SSRF-protected)
 *  7. Deterministic Evidence Quality Gate & Semantic Gap Audit (Qwen 27B specialist)
 *  8. Adaptive Iterative Research Loop: Stops on EVIDENCE_SUFFICIENT (NEVER fixed search count)
 *  9. Search Iteration Query Combination: Original + Rewritten + Missing Subtopics
 * 10. Explicit Research State Model & Concise User-Facing Telemetry
 */

import { classifyResearchIntent, RESEARCH_INTENTS } from "./researchIntentClassifier.js";
import {
  formulateResearchPlan,
  getSystemDateContext,
  sanitizePlannerQuery,
  buildSearchRecoveryQuery,
} from "./researchQueryPlanner.js";
import {
  classifySourceTier,
  evaluateEvidenceDeterministic,
  normalizeEvidencePack,
  evaluateSemanticGap,
  SOURCE_TIERS,
} from "./researchEvidenceGate.js";
import {
  MODES,
  EFFORT_LEVELS,
  REASONING_DEPTHS,
  STOP_REASONS,
  getExecutionBudget,
} from "./researchModesPolicy.js";
import { toolExecutor } from "../../tools/toolExecutor.js";
import { safeOutboundRequest, isUrlSafe } from "../../tools/network/safeHttpClient.js";
import { extractCleanArticleText } from "../../tools/modules/web/extractWebpageTool.js";
import { normalizeSearchResult } from "../../tools/modules/web/webSearchTool.js";

export const RESEARCH_LIMITS = {
  MAX_PLANNED_QUERIES: 4,
  MAX_URLS_TO_OPEN: 3,
  MAX_FOLLOWUPS: 2,
  MAX_RESEARCH_TIME_MS: 20000,
};

export const SKIP_REASONS = Object.freeze({
  DUPLICATE: "DUPLICATE",
  ITERATION_LIMIT: "ITERATION_LIMIT",
  TOOL_CALL_BUDGET_EXHAUSTED: "TOOL_CALL_BUDGET_EXHAUSTED",
  CONCURRENCY_DEFERRED: "CONCURRENCY_DEFERRED",
  INVALID_QUERY: "INVALID_QUERY",
  TIME_BUDGET_EXHAUSTED: "TIME_BUDGET_EXHAUSTED",
  EVIDENCE_SUFFICIENT: "EVIDENCE_SUFFICIENT",
  USER_ABORTED: "USER_ABORTED",
});

/**
 * Extracts publication date from HTML or URL structure
 *
 * @param {string} html
 * @param {string} url
 * @returns {string|null}
 */
export function extractPublishDate(html = "", url = "") {
  if (url) {
    const urlDateMatch = url.match(/\b(202[0-9])[/-](0[1-9]|1[0-2])[/-](0[1-9]|[12][0-9]|3[01])\b/);
    if (urlDateMatch) {
      return `${urlDateMatch[1]}-${urlDateMatch[2]}-${urlDateMatch[3]}`;
    }
  }

  if (!html || typeof html !== "string") return null;

  const metaMatches = [
    /<meta\s+property=["']article:published_time["']\s+content=["']([^"']+)["']/i,
    /<meta\s+name=["']pubdate["']\s+content=["']([^"']+)["']/i,
    /<meta\s+name=["']date["']\s+content=["']([^"']+)["']/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
    /<meta\s+property=["']og:updated_time["']\s+content=["']([^"']+)["']/i,
  ];

  for (const regex of metaMatches) {
    const match = html.match(regex);
    if (match && match[1]) {
      const cleanDate = match[1].trim().split("T")[0];
      if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return cleanDate;
      }
    }
  }

  return null;
}

/**
 * Extracts the most informative sentences/passages from article text matching inquiry dimensions
 *
 * @param {string} text
 * @param {string} query
 * @param {string[]} dimensions
 * @param {number} maxPassages
 * @returns {string[]}
 */
export function extractKeyPassages(text = "", query = "", dimensions = [], maxPassages = 5) {
  if (!text || typeof text !== "string") return [];

  const sentences = text
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 25 && s.length < 900);

  if (sentences.length === 0) {
    return text.trim() ? [text.slice(0, 2500)] : [];
  }

  const queryTerms = (query + " " + dimensions.join(" "))
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !["what", "which", "where", "tell", "about", "show", "with", "from"].includes(w));

  const scored = sentences.map((sentence) => {
    let score = 0;
    const lower = sentence.toLowerCase();
    for (const term of queryTerms) {
      if (lower.includes(term)) score += 1;
    }
    // Boost sentences containing numbers, dates, version numbers, percentages, currency, or quotes
    if (/\b(202[4-7]|\d+(?:[.,]\d+)?\s*(?:%|\$|billion|million|thousand|k|m|b|bombs|points|seats|votes|monitors|delegates|states|tokens|ms|gb|mb)?|"[^"]+"|[“'][^”']+[”'])\b/i.test(sentence)) {
      score += 1.5;
    }
    return { sentence, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const topScored = scored
    .filter((s) => s.score > 0)
    .slice(0, maxPassages)
    .map((s) => s.sentence);

  if (topScored.length > 0) {
    return topScored;
  }

  // Fallback: Return lead sentences (first ~1,500 chars) of article
  return sentences.slice(0, Math.min(3, maxPassages));
}

/**
 * Builds structured comparison dataset across dimensions for comparison & technical inquiries ONLY
 *
 * @param {Object} params
 * @param {string} params.query
 * @param {string} params.intent
 * @param {Array<Object>} params.evidencePack
 * @param {Array<string>} params.dimensions
 * @param {Function} params.callModel
 * @param {string} params.currentDateFormatted
 * @returns {Promise<Object|null>}
 */
export async function buildComparisonMatrix({
  query,
  intent,
  evidencePack = [],
  dimensions = [],
  callModel,
  currentDateFormatted,
}) {
  // CRITICAL GUARD: Never build an AI provider comparison matrix for historical or notable works!
  if (
    intent === RESEARCH_INTENTS.NOTABLE_WORKS ||
    intent === RESEARCH_INTENTS.HISTORICAL_INFORMATION ||
    intent === RESEARCH_INTENTS.BIOGRAPHICAL_INFORMATION
  ) {
    return null;
  }

  const comparisonPrompt = `User Query: "${query}"
Classified Intent: ${intent}
Date Context: ${currentDateFormatted}
Dimensions: ${dimensions.join(", ")}

Normalized Research Evidence (${evidencePack.length} items):
${evidencePack.map((e, idx) => `[Evidence ${idx + 1} (${e.sourceRole} - ${e.source} | ${e.sourceTier})]: ${e.passage}`).join("\n\n")}

Instructions:
1. Construct an objective, structured comparison matrix mapping each relevant entity/protocol across the key inquiry dimensions.
2. DO NOT declare an arbitrary overall winner. Focus on architectural or operational TRADEOFFS.
3. If information on a dimension is not in evidence, mark it as "Not specified in current evidence".

Respond strictly in JSON format:
{
  "comparisonEntities": [
    {
      "name": "Entity or Protocol Name",
      "architectureOrModel": "Primary model/architecture identifier",
      "latency": "Latency / TTFT / TTFA profile",
      "capabilities": "Core capabilities & reasoning/audio depth",
      "strengths": "Top technical/operational strengths",
      "tradeoffs": "Key limitations or cost/complexity tradeoffs",
      "bestSuitedFor": "Recommended operational use case"
    }
  ],
  "decisionTradeoffs": "2-3 sentences synthesizing the core trade-offs without declaring a single winner."
}`;

  try {
    const compAi = await callModel({
      systemPrompt: "You are an elite objective technology benchmarking analyst. Return only valid JSON without declaring an overall winner.",
      messages: [{ role: "user", content: comparisonPrompt }],
      tier: "FAST_REASONER", // Qwen 27B
      temperature: 0.1,
    });

    const raw = typeof compAi === "object" && compAi?.reply ? compAi.reply : compAi;
    let parsed = null;
    if (typeof raw === "string") {
      const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const target = match ? match[1] : raw;
      try {
        parsed = JSON.parse(target.trim());
      } catch (_) {
        const braceMatch = target.match(/\{[\s\S]*\}/);
        if (braceMatch) parsed = JSON.parse(braceMatch[0]);
      }
    } else {
      parsed = raw;
    }

    if (parsed && Array.isArray(parsed.comparisonEntities) && parsed.comparisonEntities.length > 0) {
      return parsed;
    }
  } catch (_) {}

  return null;
}

/**
 * Execute Adaptive Research Workflow
 *
 * Implements evidence-driven loop:
 *  - Primary stop condition: EVIDENCE_SUFFICIENT
 *  - Hard resource kill-switches: Time budget, tool call limit, emergency iteration ceiling
 *  - Zero fixed search counts (never "search counter == 6")
 *
 * @param {Object} params
 * @param {string} params.query
 * @param {Function} params.callModel
 * @param {Function} [params.recordStep]
 * @param {Object} [params.options]
 * @returns {Promise<Object>}
 */
export async function executeAdaptiveResearch({
  query,
  callModel,
  recordStep = () => {},
  options = {},
}) {
  const t0 = performance.now();
  const dateCtx = getSystemDateContext();
  const toolTrace = [];
  const allCitations = [];
  const seenUrls = new Set();
  const openedPages = [];
  const cumulativeEvidenceMap = new Map();
  const attemptedUrls = new Set();
  const observations = [];

  // 1. Resolve Mode & Execution Budget
  const budget = options.budget || getExecutionBudget({
    mode: options.mode || MODES.SEARCH,
    effort: options.effort || EFFORT_LEVELS.MEDIUM,
  });

  // 2. Initialize explicit Research State Model
  const researchState = {
    researchIteration: 0,
    plannedQueries: [],
    executedQueries: [],
    successfulQueries: 0,
    emptyQueries: 0,
    rejectedResults: 0,
    verifiedEvidenceCount: 0,
    openSourcesCount: 0,
    missingSubtopics: [],
    contradictions: [],
    currentEvidenceState: "INITIALIZING",
    stopReason: null,
    skippedTasks: [],
    telemetry: {
      planned: 0,
      executed: 0,
      successful: 0,
      empty: 0,
      failed: 0,
      skipped: 0,
    },
    resourceUsage: {
      totalWallClockMs: 0,
      totalToolCalls: 0,
      iterationsRun: 0,
      tokensUsedEstimate: 0,
    },
    latencyWaterfall: {
      planning: { startMs: 0, endMs: 0, durationMs: 0, success: false },
      rounds: [],
      totalDurationMs: 0,
    },
    urlObservability: [],
  };

  // 3. Research Intent Classification
  const intentInfo = classifyResearchIntent(query);

  recordStep({
    phase: "PLANNING",
    title: `Researching: ${intentInfo.intent.replace(/_/g, " ").toLowerCase()}`,
    thought: `Inquiry categorized as ${intentInfo.intent}. Mode: ${budget.mode} | Effort: ${budget.effort} | Reasoning: ${budget.reasoningDepth}.`,
    intent: intentInfo.intent,
    confidence: intentInfo.confidence,
    requiresDeepResearch: intentInfo.requiresDeepResearch,
    requiresCurrentDate: intentInfo.requiresCurrentDate,
    dimensions: intentInfo.dimensions,
    status: "completed",
  });

  const recordSkippedTask = (task, reason) => {
    if (!task) return;
    const queryStr = typeof task === "string" ? task : (task.query || "");
    const topicStr = typeof task === "object" ? (task.topic || queryStr) : queryStr;
    researchState.skippedTasks.push({
      query: queryStr,
      topic: topicStr,
      reason,
      iteration: researchState.researchIteration,
      timestamp: new Date().toISOString(),
    });
    researchState.telemetry.skipped = (researchState.telemetry.skipped || 0) + 1;
  };

  // 4. Initial Query Planning via Gemini Flash (primary research controller)
  const planningStart = performance.now();
  recordStep({
    phase: "PLANNING",
    title: "Planning research",
    thought: `Decomposing inquiry across dimensions: ${intentInfo.dimensions.slice(0, 3).join(", ")}.`,
    status: "in_progress",
  });

  const researchPlan = await formulateResearchPlan({
    query,
    intent: intentInfo.intent,
    dimensions: intentInfo.dimensions,
    callModel: (params) => callModel({ ...params, tier: budget.plannerModelTier }),
    requiresCurrentDate: intentInfo.requiresCurrentDate,
    signal: options.signal,
  });

  const planningEnd = performance.now();
  researchState.latencyWaterfall.planning = {
    startMs: Math.round(planningStart - t0),
    endMs: Math.round(planningEnd - t0),
    durationMs: Math.round(planningEnd - planningStart),
    success: true,
  };

  // Extract initial search tasks (governed by budget.maxPlannedQueriesPerIter)
  const rawTasks = Array.isArray(researchPlan.searchTasks) && researchPlan.searchTasks.length > 0
    ? researchPlan.searchTasks
    : [{ topic: "Primary search", query: sanitizePlannerQuery(query, query, dateCtx.year, intentInfo.requiresCurrentDate), freshness: intentInfo.requiresCurrentDate ? "current" : "historical" }];

  const initialTasks = rawTasks.slice(0, budget.maxPlannedQueriesPerIter);
  const excessInitialTasks = rawTasks.slice(budget.maxPlannedQueriesPerIter);
  const allInitialAdmitted = [...initialTasks, ...excessInitialTasks];

  researchState.plannedQueries.push(...allInitialAdmitted.map((t) => t?.query || ""));
  researchState.telemetry.planned += allInitialAdmitted.length;

  recordStep({
    phase: "PLANNING",
    title: `${initialTasks.length} search tasks planned`,
    thought: `Targeting: ${initialTasks.map((t) => t.topic).join("; ")}.`,
    plan: initialTasks.map((t) => `${t.topic}: "${t.query}"`),
    status: "completed",
  });

  // 5. Adaptive Research Loop (Stop Condition: Evidence Sufficiency or Hard Ceilings)
  const executedQueriesSet = new Set();
  let pendingTasks = [...allInitialAdmitted];
  let evidencePack = [];
  let detGate = null;
  let gapAudit = null;

  while (!researchState.stopReason) {
    researchState.researchIteration += 1;
    const iteration = researchState.researchIteration;
    researchState.resourceUsage.iterationsRun = iteration;

    const roundStart = performance.now();
    const currentRoundLog = {
      round: iteration,
      startMs: Math.round(roundStart - t0),
      endMs: 0,
      durationMs: 0,
      searchProviderCalls: [],
      recoverySearches: [],
      pageExtraction: {
        durationMs: 0,
        urlsProcessed: 0,
        successCount: 0,
        failureCount: 0,
      },
      semanticGap: {
        durationMs: 0,
        called: false,
        success: false,
        gapsFound: 0,
        conflictsFound: 0,
      },
      evidenceValidation: {
        durationMs: 0,
        passed: false,
        reason: null,
      },
    };

    // Hard ceiling check: User cancellation
    if (options.signal?.aborted) {
      researchState.stopReason = STOP_REASONS.USER_INTERRUPTED;
      console.warn(`🛑 [Research Ceilings] User interrupted active research`);
      while (pendingTasks.length > 0) {
        const unexecuted = pendingTasks.shift();
        recordSkippedTask(unexecuted, SKIP_REASONS.USER_ABORTED);
      }
      break;
    }

    // Hard ceiling check: Wall clock
    const elapsedNow = performance.now() - t0;
    researchState.resourceUsage.totalWallClockMs = Math.round(elapsedNow);
    const hasExecutedAnySearch = researchState.executedQueries.length > 0;
    const effectiveCeilingMs = hasExecutedAnySearch
      ? budget.maxWallClockMs
      : Math.min(budget.maxWallClockMs + 3500, (options.timeoutMs || 85000) - 10000);
    if (elapsedNow >= effectiveCeilingMs) {
      console.warn(`⚠️ [Research Ceilings] Hard time ceiling reached: ${elapsedNow.toFixed(0)}ms >= ${effectiveCeilingMs}ms (firstSearchBypass: ${!hasExecutedAnySearch})`);
      while (pendingTasks.length > 0) {
        const unexecuted = pendingTasks.shift();
        recordSkippedTask(unexecuted, SKIP_REASONS.TIME_BUDGET_EXHAUSTED);
      }
      researchState.stopReason = hasExecutedAnySearch ? STOP_REASONS.TIME_BUDGET_REACHED : STOP_REASONS.UNRESOLVED_INSUFFICIENT_EVIDENCE;
      break;
    }

    // Hard ceiling check: Total tool calls
    const toolCallsRemaining = Math.max(0, budget.maxTotalToolCalls - researchState.resourceUsage.totalToolCalls);
    if (toolCallsRemaining <= 0) {
      console.warn(`⚠️ [Research Ceilings] Total tool call ceiling reached: ${researchState.resourceUsage.totalToolCalls} >= ${budget.maxTotalToolCalls}`);
      while (pendingTasks.length > 0) {
        const unexecuted = pendingTasks.shift();
        recordSkippedTask(unexecuted, SKIP_REASONS.TOOL_CALL_BUDGET_EXHAUSTED);
      }
      researchState.stopReason = STOP_REASONS.TOOL_CALL_LIMIT_REACHED;
      break;
    }

    // Hard ceiling check: Emergency iteration ceiling
    if (iteration > budget.maxIterationsCeiling) {
      console.warn(`⚠️ [Research Ceilings] Emergency iteration ceiling reached: ${iteration} > ${budget.maxIterationsCeiling}`);
      while (pendingTasks.length > 0) {
        const unexecuted = pendingTasks.shift();
        recordSkippedTask(unexecuted, SKIP_REASONS.ITERATION_LIMIT);
      }
      researchState.stopReason = STOP_REASONS.UNRESOLVED_INSUFFICIENT_EVIDENCE;
      break;
    }

    // Deduplicate and validate pending tasks against executedQueriesSet
    const candidateTasks = [];
    while (pendingTasks.length > 0) {
      const task = pendingTasks.shift();
      if (!task || !task.query || typeof task.query !== "string" || !task.query.trim()) {
        recordSkippedTask(task || { query: "", topic: "Invalid" }, SKIP_REASONS.INVALID_QUERY);
        continue;
      }
      const key = task.query.toLowerCase().trim();
      if (executedQueriesSet.has(key) || candidateTasks.some((t) => t.query.toLowerCase().trim() === key)) {
        recordSkippedTask(task, SKIP_REASONS.DUPLICATE);
        continue;
      }
      candidateTasks.push(task);
    }

    if (candidateTasks.length === 0) {
      // No novel queries left to execute
      researchState.stopReason = detGate?.passed ? STOP_REASONS.EVIDENCE_SUFFICIENT : STOP_REASONS.UNRESOLVED_INSUFFICIENT_EVIDENCE;
      break;
    }

    // Bounded execution by maxConcurrentSearches and tool call budget
    const maxConcurrent = Number.isInteger(budget.maxConcurrentSearches) && budget.maxConcurrentSearches > 0
      ? budget.maxConcurrentSearches
      : 2;
    const executeCount = Math.min(maxConcurrent, toolCallsRemaining, candidateTasks.length);
    const tasksToExecute = candidateTasks.slice(0, executeCount);
    const unexecutedThisRound = candidateTasks.slice(executeCount);

    // Retain unexecuted tasks for subsequent rounds (deferred due to concurrency capacity)
    pendingTasks = [...unexecutedThisRound];

    // Mark queries as scheduled to prevent duplicate execution across parallel paths
    tasksToExecute.forEach((t) => {
      executedQueriesSet.add(t.query.toLowerCase().trim());
    });

    const progressTitle = iteration === 1
      ? `Searching ${tasksToExecute.length} angles`
      : `Research round ${iteration}`;

    recordStep({
      phase: "PLANNING",
      title: progressTitle,
      thought: `Round ${iteration}: Executing ${tasksToExecute.length} parallel queries.`,
      status: "in_progress",
    });

    // Execute parallel searches
    const roundPromises = tasksToExecute.map(async (task) => {
      let currentTaskQuery = sanitizePlannerQuery(task.query, query, dateCtx.year, intentInfo.requiresCurrentDate);
      if (researchState.resourceUsage.totalToolCalls >= budget.maxTotalToolCalls) {
        recordSkippedTask(task, SKIP_REASONS.TOOL_CALL_BUDGET_EXHAUSTED);
        return;
      }
      researchState.resourceUsage.totalToolCalls += 1;
      researchState.telemetry.executed += 1;
      researchState.executedQueries.push(task.query);

      const isInternalTopic = !task.topic || /^(?:Original Anchor|Primary Query Recovery|Query Recovery|Anchor Recovery|Missing Subtopic|Diagnostic|Recovery|Targeted Follow-up)/i.test(task.topic);
      const stepTopic = isInternalTopic ? currentTaskQuery.slice(0, 50) : task.topic;

      recordStep({
        phase: "TOOL_EXECUTION",
        title: `Executing search: ${stepTopic}`,
        tool: "web_search",
        args: { query: currentTaskQuery },
        status: "in_progress",
      });

      let rawExecRes = null;
      let searchErr = null;
      const searchStart = performance.now();
      try {
        rawExecRes = await toolExecutor.executeTool(
          "web_search",
          { query: currentTaskQuery },
          { context: { thinkingMode: true } }
        );
      } catch (err) {
        searchErr = err.message;
        rawExecRes = { ok: false, state: "SEARCH_ERROR", voiceSummary: err.message };
      }
      const searchDurationMs = Math.round(performance.now() - searchStart);

      let execRes = normalizeSearchResult(rawExecRes, currentTaskQuery);
      currentRoundLog.searchProviderCalls.push({
        query: currentTaskQuery,
        durationMs: searchDurationMs,
        success: execRes.ok !== false && execRes.state !== "SEARCH_ERROR",
        resultCount: execRes.sources?.length || 0,
        error: searchErr,
      });

      // Empty result recovery search
      if (!execRes.ok || execRes.state === "SEARCH_EMPTY" || execRes.sources.length === 0) {
        researchState.emptyQueries += 1;
        // Never use internal diagnostic task labels (like "Original Anchor Recovery" or "Missing Subtopic") as search queries
        const isDiagnosticTopic = !task.topic || /^(?:Original Anchor|Primary Query Recovery|Anchor Recovery|Missing Subtopic|Diagnostic|Recovery)/i.test(task.topic);
        const fallbackTopic = isDiagnosticTopic ? query : task.topic;
        const rewrittenQuery = sanitizePlannerQuery(
          buildSearchRecoveryQuery({
            originalQuery: fallbackTopic,
            failedQuery: currentTaskQuery,
            intent: intentInfo.intent,
            currentYear: dateCtx.year,
            requiresCurrentDate: intentInfo.requiresCurrentDate,
          }),
          query,
          dateCtx.year,
          intentInfo.requiresCurrentDate
        );

        if (!executedQueriesSet.has(rewrittenQuery.toLowerCase().trim())) {
          if (researchState.resourceUsage.totalToolCalls >= budget.maxTotalToolCalls) {
            recordSkippedTask({ topic: "Search Recovery", query: rewrittenQuery }, SKIP_REASONS.TOOL_CALL_BUDGET_EXHAUSTED);
          } else {
            executedQueriesSet.add(rewrittenQuery.toLowerCase().trim());
            researchState.resourceUsage.totalToolCalls += 1;
            const recStart = performance.now();
            let retryRes = null;
            let retryErr = null;
            try {
              retryRes = await toolExecutor.executeTool(
                "web_search",
                { query: rewrittenQuery },
                { context: { thinkingMode: true } }
              );
            } catch (err) {
              retryErr = err.message;
            }
            const recDurationMs = Math.round(performance.now() - recStart);
            const normalizedRetry = normalizeSearchResult(retryRes, rewrittenQuery);
            currentRoundLog.recoverySearches.push({
              query: rewrittenQuery,
              durationMs: recDurationMs,
              success: normalizedRetry.ok && (normalizedRetry.sources?.length || 0) > 0,
              resultCount: normalizedRetry.sources?.length || 0,
              error: retryErr,
            });
            if (normalizedRetry.ok && normalizedRetry.sources.length > 0) {
              execRes = normalizedRetry;
              currentTaskQuery = rewrittenQuery;
            }
          }
        }
      }

      const success = execRes.ok !== false && execRes.state !== "SEARCH_EMPTY" && execRes.sources.length > 0;
      if (success) {
        researchState.successfulQueries += 1;
        researchState.telemetry.successful += 1;
      } else if (execRes.state === "SEARCH_EMPTY" || (execRes.sources && execRes.sources.length === 0)) {
        researchState.telemetry.empty += 1;
      } else {
        researchState.telemetry.failed += 1;
      }
      const summary = execRes.voiceSummary || (execRes.data ? JSON.stringify(execRes.data).slice(0, 400) : "Search completed");

      // Ingest citations
      if (Array.isArray(execRes.sources)) {
        execRes.sources.forEach((src) => {
          if (!src || !src.url) return;
          const key = src.url.toLowerCase().trim();
          const existing = allCitations.find((c) => c.url && c.url.toLowerCase().trim() === key);
          if (existing) {
            if (!existing.matchedQueries.includes(currentTaskQuery)) {
              existing.matchedQueries.push(currentTaskQuery);
            }
          } else {
            seenUrls.add(key);
            allCitations.push({
              title: src.title || "External Reference",
              publisher: src.publisher || "Web",
              url: src.url || null,
              snippet: src.snippet || "",
              sourceType: src.sourceType || classifySourceTier(src.url, src.publisher),
              publishedAt: src.publishedAt || null,
              retrievedAt: new Date().toISOString(),
              provider: src.provider || "web_search",
              matchedQueries: [currentTaskQuery],
            });
          }
        });
      }

      observations.push({
        tool: "web_search",
        task: task.topic || currentTaskQuery,
        query: currentTaskQuery,
        success,
        state: execRes.state,
        summary,
      });

      toolTrace.push({
        tool: "web_search",
        args: { query: currentTaskQuery },
        success,
        state: execRes.state,
      });

      recordStep({
        phase: "TOOL_OBSERVATION",
        title: success ? `Found ${execRes.sources.length} sources: ${task.topic || "Search"}` : `Search returned no usable evidence`,
        tool: "web_search",
        observation: summary.slice(0, 300),
        status: success ? "completed" : "failed",
      });
    });

    await Promise.all(roundPromises);

    recordStep({
      phase: "EVALUATION",
      title: "Reviewing sources",
      thought: `Aggregated ${allCitations.length} unique sources across ${observations.length} executed queries.`,
      status: "completed",
    });

    // Deep URL opening (SSRF-safe, prioritized by Tier)
    const validUrlCitations = allCitations.filter(
      (c) => c.url && (c.url.startsWith("http://") || c.url.startsWith("https://"))
    );
    const prioritizedCandidates = [...validUrlCitations].sort((a, b) => {
      const tierScore = (t) => {
        if (t === SOURCE_TIERS.TIER_1_PRIMARY) return 4;
        if (t === SOURCE_TIERS.TIER_2_ESTABLISHED) return 3;
        if (t === SOURCE_TIERS.TIER_3_SECONDARY) return 2;
        return 1;
      };
      return tierScore(b.sourceType) - tierScore(a.sourceType);
    });

    // Open URLs up to budget.maxUrlsToOpen, pacing across rounds and avoiding retrying failed URLs
    const remainingTotalBudget = Math.max(0, budget.maxUrlsToOpen - openedPages.length);
    const remainingToolBudgetForUrls = Math.max(0, budget.maxTotalToolCalls - researchState.resourceUsage.totalToolCalls);
    const roundCandidateLimit = Math.min(2, remainingTotalBudget, remainingToolBudgetForUrls);
    const unopenedCandidates = prioritizedCandidates
      .filter((c) => {
        if (!c.url) return false;
        const low = c.url.toLowerCase().trim();
        if (attemptedUrls.has(low)) return false;
        // Opaque redirect wrappers like Google News RSS SPA cannot be scraped via direct GET; prioritize direct publisher URLs
        if (low.includes("news.google.com/rss/articles")) return false;
        return true;
      })
      .slice(0, roundCandidateLimit);

    if (unopenedCandidates.length > 0) {
      researchState.telemetry.planned += unopenedCandidates.length;

      recordStep({
        phase: "TOOL_EXECUTION",
        title: `Opening ${unopenedCandidates.length} authoritative sources`,
        thought: `Extracting primary evidence from: ${unopenedCandidates.map((c) => c.publisher || c.title).slice(0, 2).join(", ")}.`,
        urls: unopenedCandidates.map((c) => c.url),
        status: "in_progress",
      });

      const extractStart = performance.now();
      let extractedCount = 0;
      let extractFailedCount = 0;

      const openTasks = unopenedCandidates.map(async (candidate) => {
        attemptedUrls.add(candidate.url.toLowerCase().trim());
        researchState.telemetry.executed += 1;
        const urlStart = performance.now();
        let domain = "";
        try { domain = new URL(candidate.url).hostname; } catch (_) {}

        const urlLog = {
          originalUrl: candidate.url,
          canonicalUrl: null,
          domain,
          httpStatus: null,
          resolutionSuccess: false,
          extractionSuccess: false,
          responseBytes: 0,
          extractionDurationMs: 0,
          failureReason: null,
        };

        try {
          if (researchState.resourceUsage.totalToolCalls >= budget.maxTotalToolCalls) {
            urlLog.failureReason = "TOOL_CALL_BUDGET_EXHAUSTED";
            researchState.telemetry.failed += 1;
            extractFailedCount += 1;
            urlLog.extractionDurationMs = Math.round(performance.now() - urlStart);
            researchState.urlObservability.push(urlLog);
            return null;
          }
          const isSafe = await isUrlSafe(candidate.url);
          if (!isSafe) {
            urlLog.failureReason = "SSRF_BLOCKED";
            researchState.telemetry.failed += 1;
            extractFailedCount += 1;
            urlLog.extractionDurationMs = Math.round(performance.now() - urlStart);
            researchState.urlObservability.push(urlLog);
            return null;
          }
          researchState.resourceUsage.totalToolCalls += 1;
          const res = await safeOutboundRequest(candidate.url, { timeoutMs: 7000 });
          urlLog.httpStatus = res.status;
          urlLog.resolutionSuccess = res.ok;

          if (!res.ok) {
            urlLog.failureReason = `HTTP_${res.status}`;
            researchState.telemetry.failed += 1;
            extractFailedCount += 1;
            urlLog.extractionDurationMs = Math.round(performance.now() - urlStart);
            researchState.urlObservability.push(urlLog);
            return null;
          }

          const html = await res.text();
          urlLog.responseBytes = html.length;

          // Check canonical link in HTML
          const canonMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
          if (canonMatch) {
            urlLog.canonicalUrl = canonMatch[1];
          }

          const articleText = extractCleanArticleText(html);
          let passages = extractKeyPassages(articleText, query, researchPlan.dimensions, budget.maxPassagesPerSource);
          const publishDate = extractPublishDate(html, candidate.url);

          // Fallback: If no scored passages found, preserve the lead section of the article
          if ((!passages || passages.length === 0) && articleText && articleText.trim().length > 60) {
            passages = [articleText.trim().slice(0, 2500)];
          }

          if (passages && passages.length > 0) {
            urlLog.extractionSuccess = true;
            extractedCount += 1;
            researchState.telemetry.successful += 1;
            const deepItem = {
              url: candidate.url,
              canonicalUrl: urlLog.canonicalUrl,
              title: candidate.title,
              publisher: candidate.publisher,
              publishedAt: publishDate || candidate.publishedAt || null,
              retrievedAt: new Date().toISOString(),
              passage: passages.join(" "),
              sourceTier: classifySourceTier(candidate.url, candidate.publisher),
            };
            openedPages.push(deepItem);
            cumulativeEvidenceMap.set(candidate.url.toLowerCase().trim(), deepItem);
            urlLog.extractionDurationMs = Math.round(performance.now() - urlStart);
            researchState.urlObservability.push(urlLog);
            return deepItem;
          } else {
            urlLog.failureReason = "NO_USEFUL_PASSAGES";
            researchState.telemetry.empty += 1;
            extractFailedCount += 1;
            urlLog.extractionDurationMs = Math.round(performance.now() - urlStart);
            researchState.urlObservability.push(urlLog);
            return null;
          }
        } catch (err) {
          urlLog.failureReason = err.name === "AbortError" || err.message?.includes("timeout") ? "TIMEOUT" : (err.message || "FETCH_ERROR");
          researchState.telemetry.failed += 1;
          extractFailedCount += 1;
          urlLog.extractionDurationMs = Math.round(performance.now() - urlStart);
          researchState.urlObservability.push(urlLog);
          return null;
        }
      });

      await Promise.all(openTasks);
      const extractionDurationMs = Math.round(performance.now() - extractStart);
      currentRoundLog.pageExtraction = {
        durationMs: extractionDurationMs,
        urlsProcessed: unopenedCandidates.length,
        successCount: extractedCount,
        failureCount: extractFailedCount,
      };
      researchState.openSourcesCount = openedPages.length;
    }

    // Also populate cumulativeEvidenceMap with citations that have valid snippets/titles
    for (const c of allCitations) {
      if (!c.url) continue;
      const key = c.url.toLowerCase().trim();
      if (!cumulativeEvidenceMap.has(key)) {
        const text = (c.snippet || c.title || "").trim();
        if (text && text.length > 15) {
          cumulativeEvidenceMap.set(key, {
            url: c.url,
            title: c.title,
            publisher: c.publisher,
            publishedAt: c.publishedAt || null,
            retrievedAt: c.retrievedAt || new Date().toISOString(),
            passage: text,
            sourceTier: c.sourceType || classifySourceTier(c.url, c.publisher),
          });
        }
      }
    }

    // Normalize evidence pack using cumulative evidence across all rounds (append-only)
    const cumulativePassages = Array.from(cumulativeEvidenceMap.values());
    evidencePack = normalizeEvidencePack({
      citations: allCitations,
      extractedPassages: cumulativePassages.length > 0 ? cumulativePassages : openedPages,
      dimensions: researchPlan.dimensions,
    });
    researchState.verifiedEvidenceCount = evidencePack.length;

    // Deterministic Quality Gate
    recordStep({
      phase: "EVALUATION",
      title: "Checking evidence",
      thought: `Evaluating source credibility, subtopic coverage, and temporal freshness.`,
      status: "in_progress",
    });

    const valStart = performance.now();
    detGate = evaluateEvidenceDeterministic({
      query,
      observations,
      citations: allCitations,
      currentYear: dateCtx.year,
      intent: intentInfo.intent,
      requiresCurrentDate: intentInfo.requiresCurrentDate,
    });
    const valDurationMs = Math.round(performance.now() - valStart);
    currentRoundLog.evidenceValidation = {
      durationMs: valDurationMs,
      passed: detGate.passed,
      reason: detGate.reason || null,
      state: detGate.state,
    };

    researchState.rejectedResults = detGate.rejectedResults?.length || 0;

    // Evaluate evidence sufficiency:
    let isEvidenceSufficient = false;

    const hasMinSources = allCitations.length >= budget.minVerifiedSourcesForSufficiency;
    const baseGatePassed = detGate.passed && detGate.freshnessOk && hasMinSources;

    if (budget.reasoningDepth === REASONING_DEPTHS.SHALLOW || !callModel) {
      // Lightweight search/evidence cycle (LOW effort)
      isEvidenceSufficient = baseGatePassed;
    } else {
      // In-depth internal reasoning (MEDIUM, HIGH, MAX effort)
      if (evidencePack.length > 0 && detGate.passed) {
        const gapStart = performance.now();
        gapAudit = await evaluateSemanticGap({
          query,
          evidencePack,
          dimensions: researchPlan.dimensions,
          callModel,
          currentDateFormatted: dateCtx.formatted,
        });
        const gapDurationMs = Math.round(performance.now() - gapStart);
        currentRoundLog.semanticGap = {
          durationMs: gapDurationMs,
          called: true,
          success: gapAudit?.sufficient ?? false,
          gapsFound: gapAudit?.missingInformation?.length || 0,
          conflictsFound: gapAudit?.conflicts?.length || 0,
        };

        researchState.missingSubtopics = gapAudit.missingInformation || [];
        researchState.contradictions = gapAudit.conflicts || [];

        const noCriticalGaps = gapAudit.sufficient && (gapAudit.missingInformation || []).length === 0;

        // If contradiction investigation enabled and contradictions found, resolve or record
        const contradictionsHandled = !budget.investigateContradictions || (gapAudit.conflicts || []).length === 0 || iteration >= 2;

        isEvidenceSufficient = baseGatePassed && noCriticalGaps && contradictionsHandled;
      } else {
        isEvidenceSufficient = false;
      }
    }

    if (isEvidenceSufficient) {
      researchState.currentEvidenceState = "SUFFICIENT";
      researchState.stopReason = STOP_REASONS.EVIDENCE_SUFFICIENT;
      while (pendingTasks.length > 0) {
        const unneeded = pendingTasks.shift();
        recordSkippedTask(unneeded, SKIP_REASONS.EVIDENCE_SUFFICIENT);
      }
      recordStep({
        phase: "EVALUATION",
        title: "Evidence sufficient",
        thought: `Validated ${allCitations.length} sources satisfying coverage and freshness. Completing research.`,
        status: "completed",
      });
      currentRoundLog.endMs = Math.round(performance.now() - t0);
      currentRoundLog.durationMs = Math.round(performance.now() - roundStart);
      researchState.latencyWaterfall.rounds.push(currentRoundLog);
      break;
    }

    // Evidence NOT sufficient:
    // Check if we are allowed adaptive follow-up or if ceilings prevent next round
    const hasMoreIterations = budget.allowAdaptiveLoop && (iteration < budget.maxIterationsCeiling);
    const hasToolCallBudget = researchState.resourceUsage.totalToolCalls < budget.maxTotalToolCalls;
    const hasTimeBudget = (performance.now() - t0) < effectiveCeilingMs;
    const canContinueResearch = hasMoreIterations && hasToolCallBudget && hasTimeBudget;

    if (!canContinueResearch) {
      researchState.currentEvidenceState = "INSUFFICIENT";
      if (!hasToolCallBudget) {
        researchState.stopReason = STOP_REASONS.TOOL_CALL_LIMIT_REACHED;
      } else if (!hasTimeBudget) {
        researchState.stopReason = STOP_REASONS.TIME_BUDGET_REACHED;
      } else {
        researchState.stopReason = detGate.passed ? STOP_REASONS.EVIDENCE_SUFFICIENT : STOP_REASONS.UNRESOLVED_INSUFFICIENT_EVIDENCE;
      }
      
      const skipReason = !hasMoreIterations
        ? SKIP_REASONS.ITERATION_LIMIT
        : !hasToolCallBudget
        ? SKIP_REASONS.TOOL_CALL_BUDGET_EXHAUSTED
        : SKIP_REASONS.TIME_BUDGET_EXHAUSTED;

      while (pendingTasks.length > 0) {
        const unexecuted = pendingTasks.shift();
        recordSkippedTask(unexecuted, skipReason);
      }

      currentRoundLog.endMs = Math.round(performance.now() - t0);
      currentRoundLog.durationMs = Math.round(performance.now() - roundStart);
      researchState.latencyWaterfall.rounds.push(currentRoundLog);
      break;
    }

    // Apply SEARCH ITERATION RULE (Section 6 of User Request):
    // "When a search iteration is insufficient:
    //  DO NOT throw away the original query.
    //  Search using a combination of:
    //  1. original user query
    //  2. rewritten queries
    //  3. missing-subtopic queries
    //  4. targeted source-type queries when useful"
    recordStep({
      phase: "PLANNING",
      title: "Researching missing details",
      thought: `Initial evidence insufficient (${detGate.reason || "gaps remain"}). Formulating follow-up queries.`,
      status: "in_progress",
    });

    const nextTasks = [];

    // 1. Original query / recovery query variant
    const recoveryQuery = buildSearchRecoveryQuery({
      originalQuery: query,
      failedQuery: tasksToExecute[0]?.query || query,
      intent: intentInfo.intent,
      currentYear: dateCtx.year,
      requiresCurrentDate: intentInfo.requiresCurrentDate,
    });
    if (recoveryQuery) {
      const cleanRec = recoveryQuery.toLowerCase().trim();
      if (executedQueriesSet.has(cleanRec)) {
        recordSkippedTask({ topic: "Query Recovery", query: recoveryQuery }, SKIP_REASONS.DUPLICATE);
      } else {
        nextTasks.push({ topic: "Query Recovery", query: recoveryQuery });
      }
    }

    // 2. Structured Missing-Subtopic Queries (Never raw diagnostic error messages)
    const rawMissing = [
      ...(gapAudit?.missingInformation || []),
      ...(detGate.missingInformation || []),
    ];

    // Helper to sanitize missing subtopics: reject sentences that look like validator diagnostics
    const cleanSubtopics = rawMissing
      .map((item) => String(item || "").trim())
      .filter((item) => {
        if (!item || item.length < 3) return false;
        // Filter out internal validator error sentences and brackets
        if (/^(?:retrieved evidence|evidence failed|search returned|search results|deterministic checks|primary facts|authoritative web|insufficient factual|missing entity|missing subtopic|diagnostic|recovery)/i.test(item)) {
          return false;
        }
        if (/\[.*\]/.test(item) || /\{.*\}/.test(item)) {
          return false;
        }
        return true;
      });

    for (const subtopic of cleanSubtopics) {
      let subQuery = subtopic;
      const cleanSub = subtopic.replace(/[?"'.,!]/g, "").trim();
      const subWords = cleanSub.split(/\s+/);
      if (subWords.length >= 4) {
        subQuery = cleanSub;
      } else {
        const keyNouns = query
          .replace(/[?"'.,!]/g, "")
          .split(/\s+/)
          .filter((w) => w.length > 3 && !["what", "which", "where", "when", "tell", "about", "show", "with", "from", "many", "does", "said", "have", "been"].includes(w.toLowerCase()))
          .slice(0, 3)
          .join(" ");
        subQuery = `${keyNouns} ${cleanSub}`.trim();
      }

      const missingQuery = sanitizePlannerQuery(
        subQuery.replace(/\s+/g, " ").trim(),
        query,
        dateCtx.year,
        intentInfo.requiresCurrentDate
      );
      const subtopicTopic = `Subtopic: ${cleanSub.slice(0, 30)}`;
      if (!missingQuery) {
        recordSkippedTask({ topic: subtopicTopic, query: subtopic }, SKIP_REASONS.INVALID_QUERY);
      } else if (executedQueriesSet.has(missingQuery.toLowerCase().trim())) {
        recordSkippedTask({ topic: subtopicTopic, query: missingQuery }, SKIP_REASONS.DUPLICATE);
      } else if (nextTasks.some((t) => t.query.toLowerCase().trim() === missingQuery.toLowerCase().trim())) {
        recordSkippedTask({ topic: subtopicTopic, query: missingQuery }, SKIP_REASONS.DUPLICATE);
      } else {
        nextTasks.push({ topic: subtopicTopic, query: missingQuery });
      }
    }

    // 3. Rewritten / targeted queries
    if (gapAudit?.followUpTask?.query) {
      const followQuery = sanitizePlannerQuery(
        gapAudit.followUpTask.query,
        query,
        dateCtx.year,
        intentInfo.requiresCurrentDate
      );
      if (!followQuery) {
        recordSkippedTask({ topic: gapAudit.followUpTask.topic || "Targeted Follow-up", query: gapAudit.followUpTask.query }, SKIP_REASONS.INVALID_QUERY);
      } else if (executedQueriesSet.has(followQuery.toLowerCase().trim())) {
        recordSkippedTask({ topic: gapAudit.followUpTask.topic || "Targeted Follow-up", query: followQuery }, SKIP_REASONS.DUPLICATE);
      } else if (nextTasks.some((t) => t.query.toLowerCase().trim() === followQuery.toLowerCase().trim())) {
        recordSkippedTask({ topic: gapAudit.followUpTask.topic || "Targeted Follow-up", query: followQuery }, SKIP_REASONS.DUPLICATE);
      } else {
        nextTasks.push({ topic: gapAudit.followUpTask.topic || "Targeted Follow-up", query: followQuery });
      }
    }

    // Combine newly planned tasks with deferred tasks from earlier
    // Prioritize: recovery/targeted queries first, then missing subtopics, then deferred previous tasks
    const combinedTasks = [...nextTasks, ...pendingTasks];

    // Filter and deduplicate combined list
    const novelTasks = [];
    for (const task of combinedTasks) {
      const key = task.query.toLowerCase().trim();
      if (executedQueriesSet.has(key) || novelTasks.some((t) => t.query.toLowerCase().trim() === key)) {
        recordSkippedTask(task, SKIP_REASONS.DUPLICATE);
      } else {
        novelTasks.push(task);
      }
    }

    currentRoundLog.endMs = Math.round(performance.now() - t0);
    currentRoundLog.durationMs = Math.round(performance.now() - roundStart);
    researchState.latencyWaterfall.rounds.push(currentRoundLog);

    if (novelTasks.length === 0) {
      researchState.stopReason = detGate.passed ? STOP_REASONS.EVIDENCE_SUFFICIENT : STOP_REASONS.UNRESOLVED_INSUFFICIENT_EVIDENCE;
      break;
    }

    researchState.plannedQueries.push(...nextTasks.map((t) => t.query));
    researchState.telemetry.planned += nextTasks.length;
    pendingTasks = novelTasks;

    recordStep({
      phase: "PLANNING",
      title: `Cross-checking sources`,
      thought: `Formulated ${nextTasks.length} targeted follow-up queries for missing aspects (${novelTasks.length} total tasks pending).`,
      status: "completed",
    });
  }

  const durationMs = Math.round(performance.now() - t0);
  researchState.resourceUsage.totalWallClockMs = durationMs;
  researchState.latencyWaterfall.totalDurationMs = durationMs;

  // 6. Structured Comparison Matrix (for COMPARISON & TECHNICAL_RESEARCH ONLY)
  let comparisonMatrix = null;
  const isComparisonOrTechnical =
    (intentInfo.intent === RESEARCH_INTENTS.COMPARISON ||
     intentInfo.intent === RESEARCH_INTENTS.TECHNICAL_RESEARCH) &&
    intentInfo.intent !== RESEARCH_INTENTS.NOTABLE_WORKS &&
    intentInfo.intent !== RESEARCH_INTENTS.HISTORICAL_INFORMATION &&
    intentInfo.intent !== RESEARCH_INTENTS.BIOGRAPHICAL_INFORMATION;

  const comparisonDimensions = Array.isArray(researchPlan?.dimensions) && researchPlan.dimensions.length > 0
    ? researchPlan.dimensions
    : (intentInfo.dimensions || ["general_facts"]);

  if (isComparisonOrTechnical && evidencePack.length > 0) {
    recordStep({
      phase: "EVALUATION",
      title: "Synthesizing objective comparison matrix",
      thought: `Mapping trade-offs across candidate entities and dimensions (${comparisonDimensions.slice(0, 3).join(", ")}).`,
      status: "in_progress",
    });

    comparisonMatrix = await buildComparisonMatrix({
      query,
      intent: intentInfo.intent,
      evidencePack,
      dimensions: comparisonDimensions,
      callModel,
      currentDateFormatted: dateCtx.formatted,
    });

    if (comparisonMatrix) {
      recordStep({
        phase: "EVALUATION",
        title: "Comparison criteria mapped",
        thought: comparisonMatrix.decisionTradeoffs || "Comparative trade-offs established.",
        status: "completed",
      });
    }
  }

  const finalDurationMs = Math.round(performance.now() - t0);
  researchState.resourceUsage.totalWallClockMs = finalDurationMs;
  researchState.latencyWaterfall.totalDurationMs = finalDurationMs;

  // 7. Research Provenance & Metadata
  const researchMeta = {
    intent: intentInfo.intent,
    mode: budget.mode,
    effort: budget.effort,
    reasoningDepth: budget.reasoningDepth,
    temporalAnchor: intentInfo.requiresCurrentDate ? dateCtx.monthYear : "Historical / Canonical",
    queriesUsed: researchState.executedQueries.length,
    sourcesUsed: allCitations.length,
    deepPagesRead: openedPages.length,
    iterations: researchState.researchIteration,
    stopReason: researchState.stopReason || (detGate?.passed ? STOP_REASONS.EVIDENCE_SUFFICIENT : STOP_REASONS.UNRESOLVED_INSUFFICIENT_EVIDENCE),
    freshnessChecked: detGate?.freshnessOk ?? false,
    deterministicPassed: detGate?.passed ?? false,
    semanticSufficient: gapAudit?.sufficient ?? (detGate?.passed ?? false),
    researchDurationMs: finalDurationMs,
    telemetry: researchState.telemetry,
    resourceUsage: researchState.resourceUsage,
    skippedTasks: researchState.skippedTasks,
    skippedQueries: researchState.skippedTasks.length,
  };

  return {
    intent: intentInfo.intent,
    intentInfo,
    researchPlan,
    evidencePack,
    comparisonMatrix,
    citations: allCitations,
    observations,
    openedPages,
    toolTrace,
    gapAudit,
    deterministicGate: detGate,
    researchMeta,
    researchState,
    latencyWaterfall: researchState.latencyWaterfall,
    urlObservability: researchState.urlObservability,
    telemetry: researchState.telemetry,
    skippedTasks: researchState.skippedTasks,
    durationMs: finalDurationMs,
  };
}

export default {
  RESEARCH_LIMITS,
  SKIP_REASONS,
  extractPublishDate,
  extractKeyPassages,
  buildComparisonMatrix,
  executeAdaptiveResearch,
};
