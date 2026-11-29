/**
 * Groq Primary->Backup Key Failover Unit Test Suite
 * backend/tests/groq_key_failover.test.mjs
 *
 * Tests strictly offline with mocked fetch/providers to verify:
 * 1. GROQ_API_KEY is always tried first, falling back to GROQ_API_KEY2 ONLY on key/service failures
 *    (missing Key 1, 401/403, 5xx, transport network errors).
 * 2. 429 rate limits, client 4xx errors, upstream aborts, and attempt timeouts NEVER fail over to GROQ_API_KEY2.
 * 3. Every active Groq caller (ThinkingEngine, aiService, StreamingVoice, Whisper STT, MemoryWorker,
 *    SystemSettings, EvalPreflight) uses the unified policy consistently.
 */

import assert from "node:assert/strict";
import { groqKeyManager, createGroqHttpError, classifyGroqFailure } from "../services/groqKeyManager.js";
import {
  callCognitiveModel,
  COGNITIVE_MODELS,
  resetProviderCircuitBreakers,
  groqModelCooldowns,
} from "../services/thinkingEngineService.js";
import { generateAIResponse } from "../services/aiService.js";
import { streamVoiceResponse } from "../services/streamingVoiceService.js";
import { transcribeAudio } from "../services/sttService.js";
import { extractMemoriesAsync } from "../services/groqMemoryWorker.js";
import { systemSettingsService } from "../services/systemSettingsService.js";
import { runResearchEvalPreflight } from "../services/evalPreflight.js";
import { geminiKeyManager } from "../services/geminiKeyManager.js";
import memoryService from "../services/memoryService.js";

let total = 0;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  total++;
  const snapshotEnv = {
    k1: process.env.GROQ_API_KEY,
    k2: process.env.GROQ_API_KEY2,
    k2u: process.env.GROQ_API_KEY_2,
  };
  try {
    groqKeyManager.resetKeyHealth();
    resetProviderCircuitBreakers();
    groqModelCooldowns.clear();
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    process.exitCode = 1;
  } finally {
    groqKeyManager.resetKeyHealth();
    resetProviderCircuitBreakers();
    groqModelCooldowns.clear();
    if (snapshotEnv.k1 !== undefined) process.env.GROQ_API_KEY = snapshotEnv.k1;
    else delete process.env.GROQ_API_KEY;
    if (snapshotEnv.k2 !== undefined) process.env.GROQ_API_KEY2 = snapshotEnv.k2;
    else delete process.env.GROQ_API_KEY2;
    if (snapshotEnv.k2u !== undefined) process.env.GROQ_API_KEY_2 = snapshotEnv.k2u;
    else delete process.env.GROQ_API_KEY_2;
  }
}

console.log("================================================================================");
console.log("🧪 RUNNING GROQ PRIMARY->BACKUP KEY FAILOVER TEST SUITE");
console.log("================================================================================\n");

await test("1. Key discovery enforces primary->backup order, deduplication, and missing-Key1 fallback", () => {
  process.env.GROQ_API_KEY = "gsk_primary_1";
  process.env.GROQ_API_KEY2 = "gsk_backup_2";
  assert.deepEqual(groqKeyManager.getKeys(), ["gsk_primary_1", "gsk_backup_2"]);
  assert.deepEqual(
    groqKeyManager.getKeyEntries().map((e) => e.envName),
    ["GROQ_API_KEY", "GROQ_API_KEY2"]
  );

  // Deduplicates identical values
  process.env.GROQ_API_KEY2 = "gsk_primary_1";
  assert.deepEqual(groqKeyManager.getKeys(), ["gsk_primary_1"]);

  // Falls back cleanly when Key 1 is absent
  delete process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY2 = "gsk_backup_2";
  assert.deepEqual(groqKeyManager.getKeys(), ["gsk_backup_2"]);
  assert.equal(groqKeyManager.getPrimaryEntry()?.envName, "GROQ_API_KEY2");
  assert.equal(groqKeyManager.hasConfiguredKey(), true);
});

await test("2. Error classifier allows failover ONLY on 401/403/5xx/network and blocks 429/4xx/timeouts/aborts", () => {
  assert.equal(classifyGroqFailure(createGroqHttpError(401, "Invalid API Key")).failover, true);
  assert.equal(classifyGroqFailure(createGroqHttpError(401, "Invalid API Key")).markUnhealthy, true);
  assert.equal(classifyGroqFailure(createGroqHttpError(403, "Forbidden")).failover, true);
  assert.equal(classifyGroqFailure(createGroqHttpError(500, "Server error")).failover, true);
  assert.equal(classifyGroqFailure(createGroqHttpError(503, "Unavailable")).failover, true);

  const netErr = new TypeError("fetch failed");
  assert.equal(classifyGroqFailure(netErr).failover, true);

  assert.equal(classifyGroqFailure(createGroqHttpError(429, "Rate limit reached")).failover, false);
  assert.equal(classifyGroqFailure(createGroqHttpError(400, "Bad request")).failover, false);

  const timeoutErr = new Error("timed out");
  timeoutErr.isAttemptTimeout = true;
  assert.equal(classifyGroqFailure(timeoutErr).failover, false);

  const abortErr = new Error("OPERATION_ABORTED");
  abortErr.name = "AbortError";
  assert.equal(classifyGroqFailure(abortErr).failover, false);
});

await test("3. Core failover: 401 auth failure switches to Key 2 & sets cooldown; 5xx & network switch once cleanly", async () => {
  process.env.GROQ_API_KEY = "gsk_key_1";
  process.env.GROQ_API_KEY2 = "gsk_key_2";

  const seenAuth = [];
  const res401 = await groqKeyManager.executeWithFailover(async (key) => {
    seenAuth.push(key);
    if (key === "gsk_key_1") throw createGroqHttpError(401, "invalid_api_key");
    return "ok_from_backup";
  });
  assert.equal(res401, "ok_from_backup");
  assert.deepEqual(seenAuth, ["gsk_key_1", "gsk_key_2"]);

  // Next call should route directly to healthy Key 2 while Key 1 is in auth cooldown
  const seenAfterCooldown = [];
  await groqKeyManager.executeWithFailover(async (key) => {
    seenAfterCooldown.push(key);
    return "ok_direct";
  });
  assert.deepEqual(seenAfterCooldown, ["gsk_key_2"]);

  // Reset cooldown -> transient 503 fails over without putting Key 1 into cooldown
  groqKeyManager.resetKeyHealth();
  const seen503 = [];
  await groqKeyManager.executeWithFailover(async (key) => {
    seen503.push(key);
    if (key === "gsk_key_1") throw createGroqHttpError(503, "Service Unavailable");
    return "ok_503";
  });
  assert.deepEqual(seen503, ["gsk_key_1", "gsk_key_2"]);

  // Key 1 remains primary on subsequent call after transient 503
  const seenPost503 = [];
  await groqKeyManager.executeWithFailover(async (key) => {
    seenPost503.push(key);
    return "ok_primary_restored";
  });
  assert.deepEqual(seenPost503, ["gsk_key_1"]);
});

await test("4. Core strict 429 guard: executeWithFailover NEVER retries Key 2 on HTTP 429", async () => {
  process.env.GROQ_API_KEY = "gsk_key_1";
  process.env.GROQ_API_KEY2 = "gsk_key_2";

  const seen = [];
  await assert.rejects(
    () =>
      groqKeyManager.executeWithFailover(async (key) => {
        seen.push(key);
        throw createGroqHttpError(429, "rate_limit_exceeded");
      }),
    /HTTP 429/
  );
  assert.deepEqual(seen, ["gsk_key_1"], "Key 2 MUST NOT be invoked to bypass 429 rate limits");
});

await test("5. thinkingEngineService: Key 1 401/503 fails over to Key 2, while 429 never invokes Key 2", async () => {
  const origFetch = global.fetch;
  const origGemini = geminiKeyManager.executeWithFailover;
  process.env.GROQ_API_KEY = "gsk_think_1";
  process.env.GROQ_API_KEY2 = "gsk_think_2";

  try {
    const authHeaders503 = [];
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        const key = opts.headers.Authorization.replace("Bearer ", "");
        authHeaders503.push(key);
        if (key === "gsk_think_1") {
          return { ok: false, status: 503, text: async () => "Backend overload" };
        }
        return { ok: true, json: async () => ({ choices: [{ message: { content: "Rescued by backup Groq key." } }] }) };
      }
      return origFetch(url, opts);
    };

    const r503 = await callCognitiveModel({
      systemPrompt: "Test",
      messages: [{ role: "user", content: "Hello" }],
      tier: "FAST",
      forceGroq: true,
    });
    assert.equal(r503.provider, "groq");
    assert.equal(r503.reply, "Rescued by backup Groq key.");
    assert.deepEqual(authHeaders503, ["gsk_think_1", "gsk_think_2"]);

    // Verify 429 NEVER calls gsk_think_2 (advances model / trips Gemini fallback instead)
    groqKeyManager.resetKeyHealth();
    groqModelCooldowns.clear();
    const authHeaders429 = [];
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        const key = opts.headers.Authorization.replace("Bearer ", "");
        authHeaders429.push(key);
        return { ok: false, status: 429, text: async () => "Rate limit reached" };
      }
      return origFetch(url, opts);
    };
    geminiKeyManager.executeWithFailover = async () => ({
      reply: "Gemini handled after Groq 429.",
      model: "gemini-2.5-flash",
      provider: "gemini",
    });

    const r429 = await callCognitiveModel({
      systemPrompt: "Test",
      messages: [{ role: "user", content: "Rate limited turn" }],
      tier: "FAST_REASONER",
    });
    assert.equal(r429.provider, "gemini");
    assert.ok(
      authHeaders429.length >= 1 && authHeaders429.every((k) => k === "gsk_think_1"),
      `429 must never call Key 2, saw keys: ${JSON.stringify(authHeaders429)}`
    );
  } finally {
    global.fetch = origFetch;
    geminiKeyManager.executeWithFailover = origGemini;
  }
});

await test("6. aiService.generateAIResponse & streamingVoiceService: fail over to Key 2 on 401/network, never on 429", async () => {
  const origFetch = global.fetch;
  process.env.GROQ_API_KEY = "gsk_voice_1";
  process.env.GROQ_API_KEY2 = "gsk_voice_2";

  try {
    // aiService 401 -> Key 2
    const aiSeen = [];
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        const key = opts.headers.Authorization.replace("Bearer ", "");
        aiSeen.push(key);
        if (key === "gsk_voice_1") {
          return { ok: false, status: 401, text: async () => "Revoked key" };
        }
        return { ok: true, json: async () => ({ choices: [{ message: { content: "Voice reply from Key 2." } }] }) };
      }
      return origFetch(url, opts);
    };
    const aiRes = await generateAIResponse({ prompt: "Suggest a song", forceGroq: true, persona: "conversational" });
    assert.equal(aiRes.provider, "groq");
    assert.equal(aiRes.reply, "Voice reply from Key 2.");
    assert.deepEqual(aiSeen, ["gsk_voice_1", "gsk_voice_2"]);

    // aiService 429 -> Key 2 NOT called
    groqKeyManager.resetKeyHealth();
    const aiSeen429 = [];
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        aiSeen429.push(opts.headers.Authorization.replace("Bearer ", ""));
        return { ok: false, status: 429, text: async () => "TPM limit reached" };
      }
      return origFetch(url, opts);
    };
    const ai429 = await generateAIResponse({ prompt: "Hello", forceGroq: true, persona: "conversational" });
    assert.equal(ai429.provider, "fallback");
    assert.deepEqual(aiSeen429, ["gsk_voice_1"]);

    // streamingVoiceService network error -> Key 2 streams cleanly
    groqKeyManager.resetKeyHealth();
    const streamSeen = [];
    const encoder = new TextEncoder();
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        const key = opts.headers.Authorization.replace("Bearer ", "");
        streamSeen.push(key);
        if (key === "gsk_voice_1") {
          throw new TypeError("fetch failed");
        }
        const ssePayload = 'data: {"choices":[{"delta":{"content":"Streamed from backup."}}]}\n\ndata: [DONE]\n\n';
        return {
          ok: true,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(ssePayload));
              controller.close();
            },
          }),
        };
      }
      return origFetch(url, opts);
    };

    const streamRes = await streamVoiceResponse({
      prompt: "Say hi",
      forceGroq: true,
      skipAudio: true,
    });
    assert.equal(streamRes.fullText, "Streamed from backup.");
    assert.deepEqual(streamSeen, ["gsk_voice_1", "gsk_voice_2"]);
  } finally {
    global.fetch = origFetch;
  }
});

await test("7. sttService, groqMemoryWorker, systemSettingsService & evalPreflight honor Key 1 -> Key 2 policy", async () => {
  const origFetch = global.fetch;
  const origSaveMemory = memoryService.saveUserMemory;
  process.env.GROQ_API_KEY = "gsk_stt_1";
  process.env.GROQ_API_KEY2 = "gsk_stt_2";

  try {
    // STT 502 -> Key 2
    const sttSeen = [];
    global.fetch = async (url, opts) => {
      if (url.includes("groq.com/openai/v1/audio/transcriptions")) {
        const key = opts.headers.Authorization.replace("Bearer ", "");
        sttSeen.push(key);
        if (key === "gsk_stt_1") return { ok: false, status: 502, text: async () => "Bad Gateway" };
        return { ok: true, json: async () => ({ text: "Transcribed via Key 2" }) };
      }
      return origFetch(url, opts);
    };
    const sttOut = await transcribeAudio(Buffer.from("fake-audio"), "audio/webm", "en", { forceGroq: true });
    assert.equal(sttOut.text, "Transcribed via Key 2");
    assert.deepEqual(sttSeen, ["gsk_stt_1", "gsk_stt_2"]);

    // STT 429 -> Key 2 NOT called
    const stt429Seen = [];
    global.fetch = async (url, opts) => {
      if (url.includes("groq.com/openai/v1/audio/transcriptions")) {
        stt429Seen.push(opts.headers.Authorization.replace("Bearer ", ""));
        return { ok: false, status: 429, text: async () => "Rate limit" };
      }
      return origFetch(url, opts);
    };
    await assert.rejects(
      () => transcribeAudio(Buffer.from("fake-audio"), "audio/webm", "en", { forceGroq: true }),
      /Groq Whisper transcription failed/
    );
    assert.deepEqual(stt429Seen, ["gsk_stt_1"]);

    // Memory worker works when only Key 2 is configured & saves memory cleanly
    delete process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY2 = "gsk_mem_2";
    const savedFacts = [];
    const memSeen = [];
    memoryService.saveUserMemory = async (fact, uid) => {
      savedFacts.push({ fact, uid });
    };
    global.fetch = async (url, opts) => {
      if (url.includes("api.groq.com")) {
        memSeen.push(opts.headers.Authorization.replace("Bearer ", ""));
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: JSON.stringify({ has_memories: true, facts: ["Lives in Pune, India"] }) } }],
          }),
        };
      }
      return origFetch(url, opts);
    };
    await extractMemoriesAsync({
      userPrompt: "My name is Aarav and I live in Pune right now.",
      aiResponse: "Nice to meet you Aarav!",
      userId: "user_mem_test",
      intent: "GENERAL_KNOWLEDGE",
    });
    assert.deepEqual(memSeen, ["gsk_mem_2"]);
    assert.equal(savedFacts.length, 1);
    assert.equal(savedFacts[0].fact, "Lives in Pune, India");

    // systemSettingsService reports active key count without multiplying RPM/RPD
    process.env.GROQ_API_KEY = "gsk_stt_1";
    process.env.GROQ_API_KEY2 = "gsk_stt_2";
    const cfg2 = systemSettingsService.getConfig();
    assert.equal(cfg2.groqAvailable, true);
    assert.equal(cfg2.models.groq.keysActive, 2);
    assert.equal(cfg2.models.groq.totalRpm, 30);

    // evalPreflight: omits explicit groqApiKey -> Key 1 401 fails over to Key 2, Key 1 429 does NOT
    const preflightAuthSeen = [];
    const preflight401 = await runResearchEvalPreflight({
      forceGroq: true,
      groqModels: ["qwen/qwen3.8-27b"],
      minGroqRemainingRequests: 5,
      minGroqRemainingTokens: 1000,
      fetchImpl: async (_url, opts) => {
        const key = opts.headers.Authorization.replace("Bearer ", "");
        preflightAuthSeen.push(key);
        if (key === "gsk_stt_1") {
          return { ok: false, status: 401, headers: new Headers(), json: async () => ({ error: { message: "Invalid key" } }) };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-ratelimit-remaining-requests": "500", "x-ratelimit-remaining-tokens": "7000" }),
          json: async () => ({ choices: [{ message: { content: "ok" } }] }),
        };
      },
    });
    assert.equal(preflight401.ok, true);
    assert.equal(preflight401.activeKeySlot, 2);
    assert.deepEqual(preflightAuthSeen, ["gsk_stt_1", "gsk_stt_2"]);

    const preflight429Seen = [];
    const preflight429 = await runResearchEvalPreflight({
      forceGroq: true,
      groqModels: ["qwen/qwen3.8-27b"],
      fetchImpl: async (_url, opts) => {
        preflight429Seen.push(opts.headers.Authorization.replace("Bearer ", ""));
        return { ok: false, status: 429, headers: new Headers(), json: async () => ({ error: { type: "rate_limit_exceeded" } }) };
      },
    });
    assert.equal(preflight429.ok, false);
    assert.deepEqual(preflight429Seen, ["gsk_stt_1"]);
  } finally {
    global.fetch = origFetch;
    memoryService.saveUserMemory = origSaveMemory;
  }
});

console.log("\n================================================================================");
console.log(`📊 GROQ KEY FAILOVER SUITE: ${passed}/${total} PASSED (${failed} FAILED)`);
console.log("================================================================================");
