/**
 * Stage 2: Follow-Up Query Execution & Research-Budget Alignment Test Suite
 * backend/tests/stage2_followup_and_budget.test.mjs
 *
 * Verifies:
 *  1. More follow-up queries generated than per-round capacity (no silent slicing)
 *  2. Deferred queries carried forward across rounds without loss
 *  3. Tool-call budget exhausted midway through follow-up execution
 *  4. Duplicate follow-up queries explicitly recorded as skipped
 *  5. Final available iteration prevents formulating unexecutable follow-ups
 *  6. HIGH-effort multi-round research utilizes available rounds effectively
 *  7. Existing LOW and MEDIUM effort behavior and schemas preserved
 *  8. Correct telemetry for executed versus skipped queries
 *  9. Invalid query handling and explicit skip recording
 */

import assert from "node:assert/strict";
import {
  executeAdaptiveResearch,
  SKIP_REASONS,
} from "../services/research/researchOrchestrator.js";
import {
  MODES,
  EFFORT_LEVELS,
  STOP_REASONS,
  getExecutionBudget,
} from "../services/research/researchModesPolicy.js";

let testsRun = 0;
let testsPassed = 0;

async function test(name, fn) {
  testsRun++;
  try {
    await fn();
    testsPassed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING STAGE 2: FOLLOW-UP QUERY & BUDGET ALIGNMENT TEST SUITE");
console.log("================================================================================");

// -----------------------------------------------------------------------------
// 1. More Follow-Up Queries Than Per-Round Capacity (No Silent Slicing)
// -----------------------------------------------------------------------------
console.log("\n🔹 1. More Follow-Up Queries Than Per-Round Execution Capacity");
await test("Unexecuted tasks exceeding maxConcurrentSearches are deferred to pendingTasks, not silently discarded", async () => {
  const customBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 10,
    maxIterationsCeiling: 2,
    maxPlannedQueriesPerIter: 4,
    maxConcurrentSearches: 2, // Concurrency limit is 2
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 10, // Force second round
    allowAdaptiveLoop: true,
  };

  const executedSearches = [];
  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "Angle 1", query: "quantum computing qubits error rates" },
      { topic: "Angle 2", query: "quantum computing coherence times benchmark" },
      { topic: "Angle 3", query: "quantum computing topological fault tolerance" },
      { topic: "Angle 4", query: "quantum computing neutral atom processors" },
    ],
  });

  // Mock research with mock tool executor
  const result = await executeAdaptiveResearch({
    query: "State of quantum computing hardware",
    callModel: mockCallModel,
    options: {
      budget: customBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  assert.ok(result.researchState, "Must return researchState");
  assert.ok(Array.isArray(result.skippedTasks), "Must return skippedTasks array");

  // In Round 1, Angle 1 & 2 execute (concurrency 2).
  // In Round 2, Angle 3 & 4 (which were deferred) can execute or be accounted for!
  const totalExecuted = result.researchState.executedQueries.length;
  const totalSkipped = result.researchState.skippedTasks.length;
  const totalAccountedFor = totalExecuted + totalSkipped;

  assert.ok(totalExecuted >= 2, "Must execute at least 2 queries in Round 1");
  assert.ok(
    totalAccountedFor >= 4,
    `All 4 initial tasks must be executed or recorded as skipped without silent drop. Executed: ${totalExecuted}, Skipped: ${totalSkipped}`
  );
});

// -----------------------------------------------------------------------------
// 2. Remaining Queries Handled Correctly Across Rounds
// -----------------------------------------------------------------------------
console.log("\n🔹 2. Deferred Queries Carried Forward Across Rounds Without Loss");
await test("Deferred queries from round 1 execute in round 2 when iteration budget permits", async () => {
  const customBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.MEDIUM,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 20000,
    maxTotalToolCalls: 10,
    maxIterationsCeiling: 3,
    maxPlannedQueriesPerIter: 4,
    maxConcurrentSearches: 2, // 2 per round
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 10, // Force continuation
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "Part A", query: "superconductor transition temperature history" },
      { topic: "Part B", query: "high temperature cuprate mechanisms" },
      { topic: "Part C", query: "iron based superconductors discovery" },
      { topic: "Part D", query: "nickelate superconductors crystal lattice" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "superconducting materials discovery",
    callModel: mockCallModel,
    options: {
      budget: customBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.MEDIUM,
    },
  });

  // Since maxIterationsCeiling is 3 and concurrency is 2, all 4 queries should have been executed across rounds!
  const executed = result.researchState.executedQueries;
  assert.ok(
    executed.length >= 4,
    `Expected at least 4 executed queries across rounds, got ${executed.length}: ${JSON.stringify(executed)}`
  );
  assert.ok(
    executed.some((q) => q.includes("cuprate")),
    "Round 1 queries must be present"
  );
  assert.ok(
    executed.some((q) => q.includes("iron based") || q.includes("nickelate")),
    "Deferred queries from round 1 must execute in round 2"
  );
});

// -----------------------------------------------------------------------------
// 3. Tool-Call Budget Exhausted Midway
// -----------------------------------------------------------------------------
console.log("\n🔹 3. Tool-Call Budget Exhausted Midway Through Execution");
await test("When totalToolCalls hits maxTotalToolCalls, remaining tasks are explicitly marked TOOL_CALL_BUDGET_EXHAUSTED", async () => {
  const tightToolBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 2, // Hard ceiling: only 2 tool calls total!
    maxIterationsCeiling: 3,
    maxPlannedQueriesPerIter: 4,
    maxConcurrentSearches: 4,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 50, // Insufficient in round 1 to force round 2 budget check
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "T1", query: "autonomous vehicles lidar point clouds" },
      { topic: "T2", query: "autonomous vehicles radar doppler processing" },
      { topic: "T3", query: "autonomous vehicles camera sensor fusion" },
      { topic: "T4", query: "autonomous vehicles ultrasonic near field detection" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "autonomous vehicles sensor suite",
    callModel: mockCallModel,
    options: {
      budget: tightToolBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  assert.equal(
    result.researchState.resourceUsage.totalToolCalls <= tightToolBudget.maxTotalToolCalls,
    true,
    `Tool calls (${result.researchState.resourceUsage.totalToolCalls}) must not exceed maxTotalToolCalls (${tightToolBudget.maxTotalToolCalls})`
  );

  const budgetSkipped = result.skippedTasks.filter(
    (s) => s.reason === SKIP_REASONS.TOOL_CALL_BUDGET_EXHAUSTED
  );
  assert.ok(
    budgetSkipped.length >= 1,
    `Unexecuted tasks must be recorded with reason TOOL_CALL_BUDGET_EXHAUSTED. Got: ${JSON.stringify(result.skippedTasks)}`
  );
  assert.equal(result.researchState.stopReason, STOP_REASONS.TOOL_CALL_LIMIT_REACHED);
});

// -----------------------------------------------------------------------------
// 4. Duplicate Follow-Up Queries
// -----------------------------------------------------------------------------
console.log("\n🔹 4. Duplicate Follow-Up Queries Explicitly Recorded As Skipped");
await test("Duplicate follow-up queries are filtered and recorded in skippedTasks with DUPLICATE reason", async () => {
  const customBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.MEDIUM,
    reasoningDepth: "STANDARD",
    maxWallClockMs: 20000,
    maxTotalToolCalls: 10,
    maxIterationsCeiling: 2,
    maxPlannedQueriesPerIter: 2,
    maxConcurrentSearches: 2,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 10, // Force round 2
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async (params) => {
    // When called for planning
    if (params.systemPrompt?.includes("planner")) {
      return {
        searchTasks: [
          { topic: "Alpha", query: "fusion energy confinement time" },
          { topic: "Beta", query: "fusion energy plasma temperature" },
        ],
      };
    }
    // When called for semantic gap evaluation
    return {
      sufficient: false,
      missingInformation: [
        "confinement time", // Already queried! (Duplicate)
        "tokamak divertor heat flux", // Novel
      ],
      followUpTask: {
        topic: "Plasma Temp",
        query: "fusion energy plasma temperature", // Already queried! (Duplicate)
      },
    };
  };

  const result = await executeAdaptiveResearch({
    query: "fusion energy plasma confinement parameters",
    callModel: mockCallModel,
    options: {
      budget: customBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.MEDIUM,
    },
  });

  const duplicates = result.skippedTasks.filter((s) => s.reason === SKIP_REASONS.DUPLICATE);
  assert.ok(
    duplicates.length >= 1,
    `At least 1 duplicate query must be recorded in skippedTasks. Found: ${JSON.stringify(duplicates)}`
  );
  assert.ok(
    result.telemetry.skipped >= duplicates.length,
    "telemetry.skipped must reflect skipped duplicates"
  );
});

// -----------------------------------------------------------------------------
// 5. Final Available Iteration
// -----------------------------------------------------------------------------
console.log("\n🔹 5. Final Available Iteration Prevents Unexecutable Follow-ups");
await test("On final iteration (iteration === maxIterationsCeiling), orchestrator does not plan follow-up tasks that cannot run", async () => {
  const maxIter1Budget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 8,
    maxIterationsCeiling: 1, // Exactly 1 iteration allowed!
    maxPlannedQueriesPerIter: 2,
    maxConcurrentSearches: 2,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 10, // Not sufficient
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "S1", query: "spacecraft heat shield ablation" },
      { topic: "S2", query: "spacecraft re-entry atmospheric braking" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "spacecraft atmospheric entry heat dissipation",
    callModel: mockCallModel,
    options: {
      budget: maxIter1Budget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  assert.equal(result.researchState.researchIteration, 1, "Must run exactly 1 iteration");
  assert.equal(result.researchMeta.iterations, 1, "researchMeta must reflect 1 iteration");
  assert.ok(
    result.researchState.stopReason,
    "Stop reason must be set upon reaching iteration ceiling"
  );
});

// -----------------------------------------------------------------------------
// 6. HIGH-Effort Multi-Round Research
// -----------------------------------------------------------------------------
console.log("\n🔹 6. HIGH-Effort Multi-Round Research Uses Available Rounds");
await test("HIGH effort research completes multiple rounds with follow-up execution without premature ceiling abort", async () => {
  const highBudget = getExecutionBudget({
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.HIGH,
  });

  // Verify HIGH effort parameters
  assert.equal(highBudget.maxIterationsCeiling, 4, "HIGH effort has maxIterationsCeiling: 4");
  assert.equal(highBudget.maxConcurrentSearches, 4, "HIGH effort has maxConcurrentSearches: 4");
  assert.equal(highBudget.maxTotalToolCalls, 24, "HIGH effort has maxTotalToolCalls: 24");

  let gapRound = 0;
  const mockCallModel = async (params) => {
    if (params.systemPrompt?.includes("planner")) {
      return {
        searchTasks: [
          { topic: "Arch 1", query: "transformer attention memory complexity" },
          { topic: "Arch 2", query: "state space models linear recurrence" },
        ],
      };
    }
    gapRound++;
    if (gapRound === 1) {
      return {
        sufficient: false,
        missingInformation: ["hybrid mamba transformer architectures"],
        conflicts: [],
        followUpTask: {
          topic: "Hybrid SSM",
          query: "hybrid mamba transformer benchmark efficiency",
        },
      };
    }
    // Round 2 is sufficient
    return {
      sufficient: true,
      missingInformation: [],
      conflicts: [],
    };
  };

  const result = await executeAdaptiveResearch({
    query: "compare transformer and state space model architectures",
    callModel: mockCallModel,
    options: {
      budget: highBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.HIGH,
    },
  });

  assert.ok(
    result.researchState.researchIteration >= 2,
    `HIGH effort must successfully execute round 2 follow-ups. Iterations run: ${result.researchState.researchIteration}`
  );
  assert.ok(
    result.researchState.executedQueries.some((q) => q.includes("hybrid mamba")),
    "Round 2 follow-up query must have been executed in HIGH effort"
  );
});

// -----------------------------------------------------------------------------
// 7. Existing LOW and MEDIUM Effort Behavior Preserved
// -----------------------------------------------------------------------------
console.log("\n🔹 7. Existing LOW and MEDIUM Effort Behavior Preserved");
await test("LOW effort executes shallow single/double loop without breaking schema", async () => {
  const lowBudget = getExecutionBudget({ mode: MODES.SEARCH, effort: EFFORT_LEVELS.LOW });
  assert.equal(lowBudget.reasoningDepth, "SHALLOW");
  assert.equal(lowBudget.maxIterationsCeiling, 2);

  const result = await executeAdaptiveResearch({
    query: "capital of France",
    callModel: async () => ({
      searchTasks: [{ topic: "Direct", query: "capital of France Paris" }],
    }),
    options: {
      budget: lowBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  assert.ok(result.evidencePack, "Must return evidencePack");
  assert.ok(result.citations, "Must return citations");
  assert.ok(result.researchMeta, "Must return researchMeta");
  assert.equal(result.researchMeta.mode, MODES.SEARCH);
  assert.equal(result.researchMeta.effort, EFFORT_LEVELS.LOW);
});

await test("MEDIUM effort executes standard multi-query research with schema integrity", async () => {
  const medBudget = getExecutionBudget({ mode: MODES.SEARCH, effort: EFFORT_LEVELS.MEDIUM });
  assert.equal(medBudget.reasoningDepth, "STANDARD");
  assert.equal(medBudget.maxIterationsCeiling, 3);

  const result = await executeAdaptiveResearch({
    query: "latest deep learning vision models",
    callModel: async () => ({
      searchTasks: [
        { topic: "Vision Transformers", query: "vision transformers image classification 2026" },
        { topic: "Diffusion Models", query: "diffusion model latent representations" },
      ],
    }),
    options: {
      budget: medBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.MEDIUM,
    },
  });

  assert.ok(result.researchMeta, "Must return researchMeta");
  assert.equal(result.researchMeta.effort, EFFORT_LEVELS.MEDIUM);
  assert.ok(typeof result.researchMeta.skippedQueries === "number", "researchMeta.skippedQueries must be number");
});

// -----------------------------------------------------------------------------
// 8. Correct Telemetry for Executed vs Skipped Queries
// -----------------------------------------------------------------------------
console.log("\n🔹 8. Correct Telemetry for Executed vs Skipped Queries");
await test("Telemetry accurately distinguishes executed from skipped tasks without double-counting", async () => {
  const customBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 3,
    maxIterationsCeiling: 1, // Stop after round 1
    maxPlannedQueriesPerIter: 5,
    maxConcurrentSearches: 2, // Concurrency 2 -> 3 tasks unexecuted
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 50, // Insufficient in round 1 to force round 2 budget check
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "A1", query: "database sharding horizontal scaling" },
      { topic: "A2", query: "database replication raft consensus" },
      { topic: "A3", query: "database distributed transactions two phase commit" },
      { topic: "A4", query: "database consistency models linearizability" },
      { topic: "A5", query: "database log structured merge trees write amplification" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "distributed database architecture tradeoffs",
    callModel: mockCallModel,
    options: {
      budget: customBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  const { telemetry } = result;
  assert.equal(typeof telemetry.planned, "number", "telemetry.planned must be a number");
  assert.equal(typeof telemetry.executed, "number", "telemetry.executed must be a number");
  assert.equal(typeof telemetry.skipped, "number", "telemetry.skipped must be a number");

  // Executed must reflect only what ran (at most 2 in Round 1)
  assert.ok(
    telemetry.executed <= 2,
    `Executed (${telemetry.executed}) must not exceed concurrency bound (2)`
  );

  // The remaining tasks must be recorded in skippedTasks
  assert.ok(
    telemetry.skipped >= 2,
    `Skipped (${telemetry.skipped}) must account for remaining tasks that could not run`
  );

  // No task should be in both executed and skipped
  const executedSet = new Set(result.researchState.executedQueries.map((q) => q.toLowerCase().trim()));
  const actuallySkipped = result.skippedTasks.filter((s) => s.reason === SKIP_REASONS.ITERATION_LIMIT);
  for (const s of actuallySkipped) {
    assert.equal(
      executedSet.has(s.query.toLowerCase().trim()),
      false,
      `Query ${s.query} was marked skipped due to iteration limit but also executed`
    );
  }
});

// -----------------------------------------------------------------------------
// 9. Invalid Query Handling
// -----------------------------------------------------------------------------
console.log("\n🔹 9. Invalid Query Handling");
await test("Tasks with empty or non-string queries are filtered and recorded with INVALID_QUERY reason", async () => {
  const customBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 5,
    maxIterationsCeiling: 1,
    maxPlannedQueriesPerIter: 3,
    maxConcurrentSearches: 3,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 1,
    allowAdaptiveLoop: false,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "Valid", query: "solar cells perovskite efficiency records" },
      { topic: "", query: "" },
      { topic: null, query: null },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "perovskite solar cells efficiency",
    callModel: mockCallModel,
    options: {
      budget: customBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  const invalidSkips = result.skippedTasks.filter((s) => s.reason === SKIP_REASONS.INVALID_QUERY);
  assert.ok(
    invalidSkips.length >= 2,
    `Must record invalid tasks with reason INVALID_QUERY. Got: ${JSON.stringify(invalidSkips)}`
  );
});

// -----------------------------------------------------------------------------
// 10. Tool-Budget Exhaustion Disjoint State Verification
// -----------------------------------------------------------------------------
console.log("\n🔹 10. Tool-Budget Exhaustion Does Not Put Query in Both executedQueries and skippedTasks");
await test("A task skipped because tool budget is exhausted appears in skippedTasks, never in executedQueries", async () => {
  const customBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 2, // Only 2 tool calls total
    maxIterationsCeiling: 2,
    maxPlannedQueriesPerIter: 4,
    maxConcurrentSearches: 4,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 50,
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "Alpha", query: "alpha state tool budget invariant" },
      { topic: "Beta", query: "beta state tool budget invariant" },
      { topic: "Gamma", query: "gamma state tool budget invariant" },
      { topic: "Delta", query: "delta state tool budget invariant" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "tool budget invariant test",
    callModel: mockCallModel,
    options: {
      budget: customBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  const executedNormalized = new Set(result.researchState.executedQueries.map((q) => q.toLowerCase().trim()));
  const budgetSkipped = result.skippedTasks.filter(
    (s) => s.reason === SKIP_REASONS.TOOL_CALL_BUDGET_EXHAUSTED
  );

  assert.ok(budgetSkipped.length >= 1, "Must have budget-skipped tasks");
  assert.ok(executedNormalized.size <= 2, "Executed queries must not exceed tool budget");

  for (const s of budgetSkipped) {
    const key = s.query.toLowerCase().trim();
    assert.equal(
      executedNormalized.has(key),
      false,
      `Query "${s.query}" was found in BOTH executedQueries and skippedTasks (disjoint invariant violated)`
    );
  }
});

// -----------------------------------------------------------------------------
// 11. Start-of-Iteration Timeout Records All Pending Tasks
// -----------------------------------------------------------------------------
console.log("\n🔹 11. Start-of-Iteration Timeout Records All Pending Tasks");
await test("Start-of-iteration timeout drains all pending tasks with TIME_BUDGET_EXHAUSTED", async () => {
  // Case A: Round 2 start-of-iteration timeout with deferred pending tasks
  const round2TimeoutBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 10, // Tiny 10ms budget so round 2 starts after budget is elapsed
    maxTotalToolCalls: 10,
    maxIterationsCeiling: 3,
    maxPlannedQueriesPerIter: 3,
    maxConcurrentSearches: 1, // Only 1 query executes in Round 1
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 50, // Force Round 2
    allowAdaptiveLoop: true,
  };

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "T1", query: "timeout task one test" },
      { topic: "T2", query: "timeout task two test" },
      { topic: "T3", query: "timeout task three test" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "timeout handling verification",
    callModel: mockCallModel,
    options: {
      budget: round2TimeoutBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  assert.equal(result.researchState.stopReason, STOP_REASONS.TIME_BUDGET_REACHED);
  assert.equal(result.researchState.executedQueries.length, 1, "Only 1 query should have executed in round 1");

  const timeoutSkipped = result.skippedTasks.filter(
    (s) => s.reason === SKIP_REASONS.TIME_BUDGET_EXHAUSTED
  );
  assert.equal(
    timeoutSkipped.length,
    3,
    `All 3 pending tasks (deferred + recovery) must be recorded with TIME_BUDGET_EXHAUSTED at round 2 ceiling check. Got: ${timeoutSkipped.length}`
  );
  assert.equal(result.telemetry.executed, 1);
  assert.equal(result.telemetry.skipped, 3);
});

// -----------------------------------------------------------------------------
// 12. User Abort Records All Pending Tasks
// -----------------------------------------------------------------------------
console.log("\n🔹 12. User Abort Records All Pending Tasks");
await test("options.signal abort drains all pending tasks with USER_ABORTED", async () => {
  const normalBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 10,
    maxIterationsCeiling: 2,
    maxPlannedQueriesPerIter: 3,
    maxConcurrentSearches: 3,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 1,
    allowAdaptiveLoop: false,
  };

  const abortController = new AbortController();
  abortController.abort(); // Pre-aborted signal

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "A1", query: "abort task one test" },
      { topic: "A2", query: "abort task two test" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "abort handling verification",
    callModel: mockCallModel,
    options: {
      budget: normalBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
      signal: abortController.signal,
    },
  });

  assert.equal(result.researchState.stopReason, STOP_REASONS.USER_INTERRUPTED);
  const userAbortedSkipped = result.skippedTasks.filter(
    (s) => s.reason === SKIP_REASONS.USER_ABORTED
  );
  assert.equal(
    userAbortedSkipped.length,
    2,
    `All 2 pending tasks must be recorded with USER_ABORTED. Got: ${userAbortedSkipped.length}`
  );
  assert.equal(result.researchState.executedQueries.length, 0, "No searches should have executed");
});

// -----------------------------------------------------------------------------
// 13. Excess Initial Tasks Included in Planned Telemetry
// -----------------------------------------------------------------------------
console.log("\n🔹 13. Excess Initial Tasks Included in Planned Telemetry");
await test("All admitted initial tasks including excess are counted in telemetry.planned", async () => {
  const boundedPlannerBudget = {
    mode: MODES.SEARCH,
    effort: EFFORT_LEVELS.LOW,
    reasoningDepth: "SHALLOW",
    maxWallClockMs: 15000,
    maxTotalToolCalls: 10,
    maxIterationsCeiling: 1, // 1 round only
    maxPlannedQueriesPerIter: 2, // 2 per round
    maxConcurrentSearches: 2,
    maxUrlsToOpen: 0,
    maxPassagesPerSource: 2,
    minVerifiedSourcesForSufficiency: 50,
    allowAdaptiveLoop: false,
  };

  // researchQueryPlanner slices planner tasks to 4 max. 4 tasks planned with maxPlannedQueriesPerIter: 2 -> 2 initial, 2 excess
  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "P1", query: "telemetry reconciliation query 1" },
      { topic: "P2", query: "telemetry reconciliation query 2" },
      { topic: "P3", query: "telemetry reconciliation query 3" },
      { topic: "P4", query: "telemetry reconciliation query 4" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "telemetry reconciliation test",
    callModel: mockCallModel,
    options: {
      budget: boundedPlannerBudget,
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
    },
  });

  // All 4 rawTasks should be in plannedQueries and telemetry.planned (2 initial + 2 excess)
  assert.equal(result.telemetry.planned, 4, `Expected telemetry.planned === 4, got ${result.telemetry.planned}`);
  assert.equal(result.researchState.plannedQueries.length, 4, `Expected researchState.plannedQueries.length === 4, got ${result.researchState.plannedQueries.length}`);

  // 2 executed in Round 1, remaining 2 skipped due to iteration ceiling
  assert.equal(result.telemetry.executed, 2, `Expected telemetry.executed === 2, got ${result.telemetry.executed}`);
  assert.equal(result.telemetry.skipped, 2, `Expected telemetry.skipped === 2, got ${result.telemetry.skipped}`);

  // Full reconciliation: executed + skipped === planned
  assert.equal(
    result.telemetry.executed + result.telemetry.skipped,
    result.telemetry.planned,
    "telemetry.executed + telemetry.skipped must reconcile to telemetry.planned"
  );
});

// -----------------------------------------------------------------------------
// 14. No Task Recorded Twice on Timeout or Abort
// -----------------------------------------------------------------------------
console.log("\n🔹 14. No Task Recorded Twice on Timeout or Abort");
await test("Draining pending tasks on timeout/abort records each task exactly once", async () => {
  const abortController = new AbortController();
  abortController.abort();

  const mockCallModel = async () => ({
    searchTasks: [
      { topic: "U1", query: "unique task one" },
      { topic: "U2", query: "unique task two" },
      { topic: "U3", query: "unique task three" },
    ],
  });

  const result = await executeAdaptiveResearch({
    query: "deduplication on abort test",
    callModel: mockCallModel,
    options: {
      budget: {
        mode: MODES.SEARCH,
        effort: EFFORT_LEVELS.LOW,
        reasoningDepth: "SHALLOW",
        maxWallClockMs: 15000,
        maxTotalToolCalls: 10,
        maxIterationsCeiling: 2,
        maxPlannedQueriesPerIter: 3,
        maxConcurrentSearches: 3,
        maxUrlsToOpen: 0,
        maxPassagesPerSource: 2,
        minVerifiedSourcesForSufficiency: 1,
        allowAdaptiveLoop: false,
      },
      mode: MODES.SEARCH,
      effort: EFFORT_LEVELS.LOW,
      signal: abortController.signal,
    },
  });

  const recordedQueries = result.skippedTasks.map((s) => s.query);
  const uniqueQueries = new Set(recordedQueries);
  assert.equal(
    recordedQueries.length,
    uniqueQueries.size,
    `No query should appear more than once in skippedTasks. Got: ${JSON.stringify(recordedQueries)}`
  );
  assert.equal(result.telemetry.skipped, 3, "telemetry.skipped must equal 3");
});

// -----------------------------------------------------------------------------
// 16. Partial-Budget Concurrency Fallback & Input Hardening
// -----------------------------------------------------------------------------
console.log("\n🔹 16. Partial-Budget Concurrency Fallback & Input Hardening");

await test("Partial budget with missing, invalid, zero, negative, and positive maxConcurrentSearches", async () => {
  const degenerateCases = [
    { name: "missing/undefined", val: undefined, expectExecutedAtLeast: 2 },
    { name: "invalid string ('three')", val: "three", expectExecutedAtLeast: 2 },
    { name: "zero (0)", val: 0, expectExecutedAtLeast: 2 },
    { name: "negative (-2)", val: -2, expectExecutedAtLeast: 2 },
    { name: "valid positive (3)", val: 3, expectExecutedAtLeast: 3 },
  ];

  for (const c of degenerateCases) {
    const mockToolExecutor = {
      executeTool: async () => ({
        ok: true,
        state: "SEARCH_SUCCESS",
        sources: [{ title: "Test", url: "https://example.com", snippet: "Sample snippet" }],
      }),
    };

    const budget = {
      maxWallClockMs: 15000,
      maxTotalToolCalls: 10,
      maxIterationsCeiling: 2,
      maxPlannedQueriesPerIter: 3,
      mode: "SEARCH",
      effort: "LOW",
    };
    if (c.val !== undefined) {
      budget.maxConcurrentSearches = c.val;
    }

    const res = await executeAdaptiveResearch({
      query: "What is the history of computing?",
      callModel: async () => ({
        searchTasks: [
          { topic: "Angle 1", query: "early computing history", freshness: "historical", sourcePreference: "official" },
          { topic: "Angle 2", query: "mechanical computers babbage", freshness: "historical", sourcePreference: "official" },
          { topic: "Angle 3", query: "turing eniac electronic computers", freshness: "historical", sourcePreference: "official" },
        ],
      }),
      toolExecutor: mockToolExecutor,
      options: {
        budget,
      },
    });

    assert.ok(
      res.researchState.executedQueries.length >= c.expectExecutedAtLeast,
      `Case ${c.name} must execute at least ${c.expectExecutedAtLeast} searches, got: ${res.researchState.executedQueries.length}`
    );
    assert.notEqual(res.researchState.stopReason, "TOOL_CALL_LIMIT_REACHED");
  }
});

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------
console.log("\n================================================================================");
console.log(`TOTAL TARGETED TESTS: ${testsRun}`);
console.log(`PASSED:               ${testsPassed}`);
console.log(`FAILED:               ${testsRun - testsPassed}`);
console.log("================================================================================");

if (testsRun === testsPassed) {
  console.log("🎉 ALL STAGE 2 FOLLOW-UP & BUDGET ALIGNMENT TESTS PASSED!");
} else {
  process.exit(1);
}
