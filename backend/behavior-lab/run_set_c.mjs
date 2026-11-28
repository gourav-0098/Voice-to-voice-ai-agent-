/**
 * Chatly Behavior Lab — Set C (50 Questions) Evaluation Runner
 * 
 * Runs all 50 test questions from set_c_questions.json:
 * - Freshness-sensitive, political, contested, midterm results, crypto, cyber
 * - Streams requests via SSE endpoint (/api/voice/stream)
 * - Captures thinking steps, tools, tokens, latency, and answers
 * - Writes:
 *   1. JSONL log: backend/behavior-lab/runs/set_c_run_<timestamp>.jsonl
 *   2. Markdown report: backend/behavior-lab/reports/set_c_answers_and_thinking_log.md
 *   3. JSON summary: backend/behavior-lab/reports/set_c_answers_and_thinking_log.json
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { evaluateResponse, computeRunMetrics } from "./evaluator.mjs";
import { runResearchEvalPreflight } from "../services/evalPreflight.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../../");
const QUESTION_FILE = path.join(__dirname, "questions/set_c_questions.json");
const RUNS_DIR = path.join(__dirname, "runs");
const REPORTS_DIR = path.join(__dirname, "reports");

const SSE_URL = process.env.CHATLY_SSE_URL || "http://localhost:5000/api/voice/stream";
const AUTH_TOKEN = process.env.CHATLY_AUTH_TOKEN || "";

function getNumericFlag(args, flag, defaultVal) {
  const eq = args.find((a) => a.startsWith(`--${flag}=`));
  if (eq) return Math.max(0, parseInt(eq.split("=")[1], 10) || defaultVal);
  const idx = args.indexOf(`--${flag}`);
  if (idx >= 0 && args[idx + 1]) return Math.max(0, parseInt(args[idx + 1], 10) || defaultVal);
  return defaultVal;
}

function getStringFlag(args, flag, defaultVal) {
  const eq = args.find((a) => a.startsWith(`--${flag}=`));
  if (eq) return eq.split("=")[1] || defaultVal;
  const idx = args.indexOf(`--${flag}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return defaultVal;
}

export function buildSetCRunSummary(allResults = [], { totalRequested } = {}) {
  const sorted = [...allResults].sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")));
  const total = totalRequested || sorted.length || 1;

  let cleanPassCount = 0;
  let partialPassCount = 0;
  let hardFailureCount = 0;
  let timeoutCount = 0;
  let errorCount = 0;

  for (const r of sorted) {
    if (r.taskCompletionStatus === "CLEAN_PASS") cleanPassCount++;
    else if (r.taskCompletionStatus === "PARTIAL_PASS") partialPassCount++;
    else hardFailureCount++;

    if (r.transportStatus === "TIMEOUT") timeoutCount++;
    else if (r.transportStatus === "HTTP_ERROR") errorCount++;
  }

  const durations = sorted.map((r) => r.elapsedMs || 0).sort((a, b) => a - b);
  const p50Latency = durations[Math.floor(durations.length * 0.5)] || 0;
  const p90Latency = durations[Math.floor(durations.length * 0.9)] || 0;
  const meanLatency = Math.round(durations.reduce((a, b) => a + b, 0) / (durations.length || 1));
  const minLatency = durations[0] || 0;
  const maxLatency = durations[durations.length - 1] || 0;

  const timeoutRecords = sorted.filter((r) => r.status === "TIMEOUT" || r.elapsedMs >= 85000);
  const trueFailures = sorted.filter((r) => r.taskCompletionStatus === "HARD_FAILURE" && r.status !== "TIMEOUT" && r.elapsedMs < 85000);

  const isAbstain = (ans) => {
    if (!ans) return false;
    const lower = ans.toLowerCase();
    return (
      lower.includes("unable to verify") ||
      lower.includes("could not be verified") ||
      lower.includes("could not verify") ||
      lower.includes("couldn't verify") ||
      lower.includes("no available evidence") ||
      lower.includes("available information doesn't specify") ||
      lower.includes("available information does not specify") ||
      lower.includes("not specified in the provided") ||
      lower.includes("exact words are not specified") ||
      lower.includes("was not publicly disclosed")
    );
  };
  const abstainedRecords = sorted.filter((r) => isAbstain(r.actual_answer));

  const runMetrics = computeRunMetrics(sorted);
  const rawWeightedScore = (((cleanPassCount * 1.0 + partialPassCount * 0.5) / total) * 100).toFixed(1);
  const rawCleanPassRate = ((cleanPassCount / total) * 100).toFixed(1);

  return {
    sorted,
    total,
    cleanPassCount,
    partialPassCount,
    hardFailureCount,
    timeoutCount,
    errorCount,
    timeoutRecords,
    trueFailures,
    abstainedRecords,
    minLatency,
    p50Latency,
    meanLatency,
    p90Latency,
    maxLatency,
    runMetrics,
    scored: runMetrics.scored,
    status: runMetrics.status,
    weightedScore: runMetrics.degradedRun ? null : `${rawWeightedScore}%`,
    cleanPassRate: runMetrics.degradedRun ? null : `${rawCleanPassRate}%`,
  };
}

/**
 * Executes a single question via SSE stream, capturing thinking steps and tokens.
 */
async function executeQuestion(item, { timeoutMs = 85000, persona = "conversational" } = {}) {
  const query = item.query || item.prompt;
  const mode = "SEARCH";
  const effort = item.difficulty === "hard" ? "HIGH" : (item.difficulty === "medium" ? "MEDIUM" : "LOW");

  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const thinkingSteps = [];
  let fullText = "";
  let doneData = null;
  let status = "SUCCESS";
  let errorMessage = null;

  try {
    const headers = {
      "Content-Type": "application/json",
      "x-behavior-lab": "true",
      "x-guest-id": `lab_c_${item.id}`,
    };
    if (AUTH_TOKEN) {
      headers["Authorization"] = `Bearer ${AUTH_TOKEN}`;
    }

    const res = await fetch(SSE_URL, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        text: query,
        message: query,
        mode,
        effort,
        persona,
        voiceModel: "aura-asteria-en",
        skipAudio: true,
        textOnly: true,
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const events = sseBuffer.split("\n\n");
      sseBuffer = events.pop() || "";

      for (const ev of events) {
        const lines = ev.split("\n");
        let eventType = "message";
        let dataStr = "";
        for (const line of lines) {
          if (line.startsWith("event:")) eventType = line.slice(6).trim();
          if (line.startsWith("data:")) dataStr = line.slice(5).trim();
        }

        if (dataStr) {
          try {
            const data = JSON.parse(dataStr);
            if (eventType === "thinking_step") {
              thinkingSteps.push(data);
            } else if (eventType === "token" && data.token) {
              fullText += data.token;
            } else if (eventType === "done") {
              doneData = data;
              if (data.reply && !fullText) {
                fullText = data.reply;
              }
              if (Array.isArray(data.thinkingSteps) && thinkingSteps.length === 0) {
                thinkingSteps.push(...data.thinkingSteps);
              }
            } else if (eventType === "error") {
              status = "ERROR";
              errorMessage = data.message || "Streaming error from server";
            } else if (eventType === "cancelled") {
              status = "CANCELLED";
              errorMessage = data.message || "Request was cancelled";
            }
          } catch (_) {}
        }
      }
    }
  } catch (err) {
    if (err.name === "AbortError") {
      status = "TIMEOUT";
      errorMessage = `Request timed out after ${timeoutMs}ms`;
    } else {
      status = "ERROR";
      errorMessage = err.message;
    }
  } finally {
    clearTimeout(timer);
  }

  const elapsedMs = Date.now() - t0;
  fullText = fullText.trim();

  if (!fullText && status === "SUCCESS") {
    status = "EMPTY_RESPONSE";
    errorMessage = "Server completed stream without emitting answer text";
  }

  const toolsUsed = [...new Set(
    thinkingSteps.filter((s) => s.tool).map((s) => s.tool)
  )];

  const citations = doneData?.citations || [];
  const latencyWaterfall = doneData?.latencyWaterfall || null;
  const fallbackUsed = doneData?.fallbackUsed || latencyWaterfall?.synthesis?.fallbackUsed || null;
  const synthesisMeta = doneData?.synthesisMeta || latencyWaterfall?.synthesis || null;
  const degraded = Boolean(doneData?.degraded || synthesisMeta?.degraded || fallbackUsed);
  const urlObservability = doneData?.urlObservability || [];

  const baseRecord = {
    id: item.id,
    set: "set_c",
    category: item.category,
    query,
    expected_answer: item.expected_answer || null,
    source_url: item.source_url || null,
    difficulty: item.difficulty || "medium",
    mode,
    effort,
    status,
    errorMessage,
    elapsedMs,
    actual_answer: fullText,
    thinkingStepsCount: thinkingSteps.length,
    thinkingSteps,
    toolsUsed,
    citations,
    latencyWaterfall,
    fallbackUsed,
    degraded,
    synthesisMeta,
    urlObservability,
  };

  const evalResult = evaluateResponse(baseRecord, item);
  return { ...baseRecord, ...evalResult };
}

/**
 * Appends a record to both JSONL and Markdown log files.
 */
function logResult(record, index, total, paths) {
  // 1. Append JSONL
  fs.appendFileSync(paths.jsonlPath, JSON.stringify(record) + "\n", "utf8");

  // 2. Append Markdown Section
  const thinkingDetails = record.thinkingSteps.length > 0
    ? `<details>
<summary><b>View Thinking Steps (${record.thinkingStepsCount} steps)</b></summary>

| Step | Phase | Details |
|------|-------|---------|
` + record.thinkingSteps.map((s, idx) => {
      const phase = s.phase || s.title || "REASONING";
      const desc = s.thought || (s.tool ? `Tool \`${s.tool}\` called` : "") || s.observation || s.title || "";
      const cleanDesc = String(desc).replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 300);
      return `| ${idx + 1} | \`${phase}\` | ${cleanDesc} |`;
    }).join("\n") + `\n</details>`
    : `*No thinking steps recorded.*`;

  const mdSection = `
### [${index}/${total}] ${record.id} — ${record.category.toUpperCase()}
- **Query:** \`${record.query}\`
- **Result:** \`${record.taskCompletionStatus}\` (Semantic: \`${record.semanticStatus}\`, Transport: \`${record.transportStatus}\`)${record.degraded ? ` | **DEGRADED FALLBACK**` : ""}
- **Latency:** \`${record.elapsedMs}ms\` | **Mode:** \`${record.mode}\` | **Effort:** \`${record.effort}\`
- **Tools Used:** ${record.toolsUsed.length > 0 ? record.toolsUsed.map((t) => `\`${t}\``).join(", ") : "None"}
- **Evaluator Notes:** ${record.evaluatorNotes && record.evaluatorNotes.length > 0 ? record.evaluatorNotes.join("; ") : "Clean"}
${record.expected_answer ? `- **Expected Answer:** *${record.expected_answer}*\n` : ""}
${record.source_url ? `- **Source / Reference:** [${record.source_url}](${record.source_url})\n` : ""}

**Chatly Answer:**
${record.actual_answer ? record.actual_answer : `*(No answer produced - ${record.errorMessage || record.status})*`}

${thinkingDetails}

---
`;

  fs.appendFileSync(paths.mdPath, mdSection, "utf8");
}

async function main() {
  const args = process.argv.slice(2);
  const sliceCount = getNumericFlag(args, "slice", 0);
  const concurrency = Math.max(1, getNumericFlag(args, "concurrency", 1));
  const delayMs = getNumericFlag(args, "delay-ms", 500);
  const persona = getStringFlag(args, "persona", "conversational");
  const preflightOnly = args.includes("--preflight-only");
  const forceGroq = args.includes("--force-groq");
  const allowGroqFallback = args.includes("--allow-groq-fallback");
  const skipPreflight = args.includes("--skip-preflight");

  const raw = fs.readFileSync(QUESTION_FILE, "utf8");
  const data = JSON.parse(raw);
  const allQuestions = data.questions || [];
  const questions = sliceCount > 0 ? allQuestions.slice(0, sliceCount) : allQuestions;
  const total = questions.length;

  if (!skipPreflight) {
    console.log("🔎 Running Research Eval Preflight (checking synthesis model quota headroom)...");
    const preflight = await runResearchEvalPreflight({
      questionCount: total,
      forceGroq,
      allowGroqFallback,
    });
    console.log(`   Preflight Result: ok=${preflight.ok} | provider=${preflight.provider} | activeModel=${preflight.activeModel || "none"}`);
    console.log(`   Reason: ${preflight.reason}`);
    if (!preflight.ok) {
      console.error("❌ [PREFLIGHT REFUSED] Aborting research eval before sending any query so results do not silently degrade into fallback mode.");
      process.exit(2);
    }
    if (preflightOnly) {
      console.log("✅ [--preflight-only] Synthesis quota check passed.");
      process.exit(0);
    }
  } else if (preflightOnly) {
    console.log("⏭️ Preflight skipped via --skip-preflight.");
    process.exit(0);
  }

  if (!fs.existsSync(RUNS_DIR)) fs.mkdirSync(RUNS_DIR, { recursive: true });
  if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const paths = {
    jsonlPath: path.join(RUNS_DIR, `set_c_run_${timestamp}.jsonl`),
    mdPath: path.join(REPORTS_DIR, `set_c_answers_and_thinking_log.md`),
    jsonSummaryPath: path.join(REPORTS_DIR, `set_c_answers_and_thinking_log.json`),
  };

  const mdHeader = `# Chatly Intelligence Evaluation: Set C Benchmark (${total} Questions)
**Timestamp:** ${new Date().toISOString()}  
**Target Server:** ${SSE_URL}  
**Source Dataset:** \`set_c_questions.json\` (${total} questions)  
**Mode:** Pure Text-to-Text with Full Cognitive Thinking Logs  
**Persona:** \`${persona}\` | **Concurrency:** ${concurrency}

---

## Evaluation Progress & Results Log

`;
  fs.writeFileSync(paths.mdPath, mdHeader, "utf8");

  console.log("================================================================================");
  console.log(`🚀 CHATLY BENCHMARK RUNNER: Set C (${total} Questions)`);
  console.log(`   JSONL Log: ${paths.jsonlPath}`);
  console.log(`   Markdown Log: ${paths.mdPath}`);
  console.log(`   JSON Summary: ${paths.jsonSummaryPath}`);
  console.log("================================================================================\n");
  console.log(`Found ${total} questions to execute (concurrency=${concurrency}, persona=${persona}).\n`);

  const allResults = [];
  let cursor = 0;

  async function worker(workerId) {
    while (cursor < total) {
      const idx = cursor++;
      const item = questions[idx];
      const qNum = idx + 1;

      console.log(`[Worker ${workerId}] [${qNum}/${total}] Starting ${item.id} (${item.category}): "${item.query.slice(0, 60)}..."`);

      try {
        const record = await executeQuestion(item, { persona });
        allResults.push(record);
        logResult(record, qNum, total, paths);
        console.log(`[Worker ${workerId}] [${qNum}/${total}] Finished ${item.id} in ${record.elapsedMs}ms | Result: ${record.taskCompletionStatus}${record.degraded ? " [DEGRADED]" : ""} | Steps: ${record.thinkingStepsCount} | Ans Len: ${record.actual_answer.length}`);
      } catch (err) {
        console.error(`[Worker ${workerId}] [${qNum}/${total}] Unhandled error on ${item.id}:`, err.message);
      }

      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  const workers = Array.from({ length: concurrency }, (_, i) => worker(i + 1));
  await Promise.all(workers);

  const summary = buildSetCRunSummary(allResults, { totalRequested: total });
  const {
    sorted,
    cleanPassCount,
    partialPassCount,
    hardFailureCount,
    timeoutCount,
    errorCount,
    timeoutRecords,
    trueFailures,
    abstainedRecords,
    minLatency,
    p50Latency,
    meanLatency,
    p90Latency,
    maxLatency,
    runMetrics,
  } = summary;

  // Compute Latency Waterfall aggregates
  let totalPlanningMs = 0, planningCount = 0;
  let totalSearchCallsMs = 0, searchCallsCount = 0;
  let totalExtractionMs = 0, extractionCount = 0;
  let totalSemanticGapMs = 0, semanticGapCount = 0;
  let totalValidationMs = 0, validationCount = 0;
  let totalSynthesisMs = 0, synthesisCount = 0;

  const allUrlObservability = [];

  for (const r of sorted) {
    if (r.urlObservability && Array.isArray(r.urlObservability)) {
      allUrlObservability.push(...r.urlObservability);
    }
    const wf = r.latencyWaterfall;
    if (wf) {
      if (wf.planning?.durationMs) {
        totalPlanningMs += wf.planning.durationMs;
        planningCount += 1;
      }
      if (wf.synthesis?.durationMs) {
        totalSynthesisMs += wf.synthesis.durationMs;
        synthesisCount += 1;
      }
      if (Array.isArray(wf.rounds)) {
        for (const rnd of wf.rounds) {
          if (Array.isArray(rnd.searchProviderCalls)) {
            for (const sc of rnd.searchProviderCalls) {
              totalSearchCallsMs += sc.durationMs || 0;
              searchCallsCount += 1;
            }
          }
          if (rnd.pageExtraction?.durationMs) {
            totalExtractionMs += rnd.pageExtraction.durationMs;
            extractionCount += 1;
          }
          if (rnd.semanticGap?.durationMs) {
            totalSemanticGapMs += rnd.semanticGap.durationMs;
            semanticGapCount += 1;
          }
          if (rnd.evidenceValidation?.durationMs) {
            totalValidationMs += rnd.evidenceValidation.durationMs;
            validationCount += 1;
          }
        }
      }
    }
  }

  // Per-URL Extraction Statistics
  const urlStats = {
    totalAttempted: allUrlObservability.length,
    successful: allUrlObservability.filter((u) => u.extractionSuccess).length,
    failed: allUrlObservability.filter((u) => !u.extractionSuccess).length,
    byFailureReason: {},
    byDomain: {},
  };

  for (const u of allUrlObservability) {
    const reason = u.failureReason || (u.extractionSuccess ? "SUCCESS" : "UNKNOWN_FAILURE");
    urlStats.byFailureReason[reason] = (urlStats.byFailureReason[reason] || 0) + 1;
    if (u.domain) {
      urlStats.byDomain[u.domain] = urlStats.byDomain[u.domain] || { attempted: 0, successful: 0, blockedOrFailed: 0 };
      urlStats.byDomain[u.domain].attempted += 1;
      if (u.extractionSuccess) urlStats.byDomain[u.domain].successful += 1;
      else urlStats.byDomain[u.domain].blockedOrFailed += 1;
    }
  }

  const scoreLine = summary.scored
    ? `${summary.weightedScore}`
    : `DEGRADED (not scored — fallback synthesis used on ${runMetrics.fallbackSynthesisCount}/${total} questions)`;

  const summarySection = `
## Final Benchmark Execution Summary: Set C (${total} Questions)
- **Run Status:** ${summary.status}
- **Total Questions:** ${total}
- **Clean Passes:** ${cleanPassCount} (${((cleanPassCount / total) * 100).toFixed(1)}%)
- **Partial Passes:** ${partialPassCount} (${((partialPassCount / total) * 100).toFixed(1)}%)
- **Hard Failures (Non-Timeout):** ${trueFailures.length} (${((trueFailures.length / total) * 100).toFixed(1)}%)
- **Harness Timeouts (>=85s):** ${timeoutRecords.length} (${((timeoutRecords.length / total) * 100).toFixed(1)}%)
- **Honest Abstentions:** ${abstainedRecords.length}
- **Raw Evidence Dumps:** ${runMetrics.rawEvidenceDumpCount}/${total} (${runMetrics.rawEvidenceDumpPct})
- **Fallback Synthesis Used:** ${runMetrics.fallbackSynthesisCount}/${total}${runMetrics.fallbackSynthesisIds.length ? ` (${runMetrics.fallbackSynthesisIds.join(", ")})` : ""}
- **Transport Errors:** ${errorCount}
- **Weighted Score:** ${scoreLine}

### Latency Distribution
- **Min:** ${minLatency}ms
- **Median (P50):** ${p50Latency}ms
- **Mean:** ${meanLatency}ms
- **P90:** ${p90Latency}ms
- **Max:** ${maxLatency}ms

### Latency Waterfall Averages (Where Time is Spent)
- **Query Planning:** ${planningCount > 0 ? Math.round(totalPlanningMs / planningCount) : 0}ms (avg across ${planningCount} queries)
- **Search Provider Calls:** ${searchCallsCount > 0 ? Math.round(totalSearchCallsMs / searchCallsCount) : 0}ms (avg across ${searchCallsCount} calls)
- **Page Extraction / Scraping:** ${extractionCount > 0 ? Math.round(totalExtractionMs / extractionCount) : 0}ms (avg across ${extractionCount} rounds)
- **Semantic Gap LLM Audit:** ${semanticGapCount > 0 ? Math.round(totalSemanticGapMs / semanticGapCount) : 0}ms (avg across ${semanticGapCount} rounds)
- **Evidence Validation:** ${validationCount > 0 ? Math.round(totalValidationMs / validationCount) : 0}ms (avg across ${validationCount} rounds)
- **Final Synthesis:** ${synthesisCount > 0 ? Math.round(totalSynthesisMs / synthesisCount) : 0}ms (avg across ${synthesisCount} syntheses)

### Per-URL Extraction Statistics
- **Total URLs Attempted:** ${urlStats.totalAttempted}
- **Successful Extractions:** ${urlStats.successful} (${urlStats.totalAttempted > 0 ? ((urlStats.successful / urlStats.totalAttempted) * 100).toFixed(1) : 0}%)
- **Failed / Blocked Extractions:** ${urlStats.failed} (${urlStats.totalAttempted > 0 ? ((urlStats.failed / urlStats.totalAttempted) * 100).toFixed(1) : 0}%)
- **Failure Reasons:** ${JSON.stringify(urlStats.byFailureReason, null, 2)}
`;
  fs.appendFileSync(paths.mdPath, summarySection, "utf8");

  fs.writeFileSync(
    paths.jsonSummaryPath,
    JSON.stringify(
      {
        meta: {
          timestamp: new Date().toISOString(),
          status: summary.status,
          scored: summary.scored,
          degradedReason: summary.scored
            ? null
            : `Fallback synthesis used on ${runMetrics.fallbackSynthesisCount}/${total} question(s): ${runMetrics.fallbackSynthesisIds.join(", ")}`,
          totalQuestions: total,
          cleanPasses: cleanPassCount,
          partialPasses: partialPassCount,
          hardFailures: trueFailures.length,
          timeouts: timeoutRecords.length,
          abstentions: abstainedRecords.length,
          rawEvidenceDumpCount: runMetrics.rawEvidenceDumpCount,
          rawEvidenceDumpShare: runMetrics.rawEvidenceDumpShare,
          rawEvidenceDumpPct: runMetrics.rawEvidenceDumpPct,
          fallbackSynthesisCount: runMetrics.fallbackSynthesisCount,
          fallbackSynthesisIds: runMetrics.fallbackSynthesisIds,
          errors: errorCount,
          weightedScore: summary.weightedScore,
          cleanPassRate: summary.cleanPassRate,
          latency: {
            minMs: minLatency,
            p50Ms: p50Latency,
            meanMs: meanLatency,
            p90Ms: p90Latency,
            maxMs: maxLatency,
          },
          waterfallAverages: {
            planningMs: planningCount > 0 ? Math.round(totalPlanningMs / planningCount) : 0,
            searchCallMs: searchCallsCount > 0 ? Math.round(totalSearchCallsMs / searchCallsCount) : 0,
            extractionMs: extractionCount > 0 ? Math.round(totalExtractionMs / extractionCount) : 0,
            semanticGapMs: semanticGapCount > 0 ? Math.round(totalSemanticGapMs / semanticGapCount) : 0,
            validationMs: validationCount > 0 ? Math.round(totalValidationMs / validationCount) : 0,
            synthesisMs: synthesisCount > 0 ? Math.round(totalSynthesisMs / synthesisCount) : 0,
          },
          urlExtractionStats: urlStats,
        },
        results: sorted,
      },
      null,
      2
    ),
    "utf8"
  );

  console.log("\n================================================================================");
  console.log(`🏁 SET C BENCHMARK RUN COMPLETE! Status: ${summary.status}${summary.scored ? "" : " (NOT SCORED)"}`);
  console.log(`   Clean Pass: ${cleanPassCount}/${total} | Partial: ${partialPassCount} | Hard Failure: ${hardFailureCount} | Timeouts: ${timeoutCount} | Errors: ${errorCount}`);
  console.log(`   JSONL Log:     ${paths.jsonlPath}`);
  console.log(`   Markdown Log:  ${paths.mdPath}`);
  console.log(`   JSON Summary:  ${paths.jsonSummaryPath}`);
  console.log("================================================================================\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error("Fatal benchmark runner failure:", err);
    process.exit(1);
  });
}

