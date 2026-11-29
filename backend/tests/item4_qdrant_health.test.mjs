/**
 * Item 4 Unit Tests: Qdrant Startup Health Check & /health Status Exposure
 * backend/tests/item4_qdrant_health.test.mjs
 */

import assert from "node:assert/strict";
import http from "node:http";
import {
  checkQdrantStartupHealth,
  getMemoryHealthStatus,
  sanitizeMemoryErrorReason,
} from "../services/memoryService.js";
import { groqKeyManager } from "../services/groqKeyManager.js";

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log("🧪 RUNNING ITEM 4 QDRANT HEALTH CHECK UNIT TESTS\n");

await test("checkQdrantStartupHealth logs warning without leaking URLs or API keys when unreachable", async () => {
  const warnings = [];
  const fakeLogger = {
    log: () => {},
    warn: (msg) => warnings.push(String(msg)),
  };
  const fakeErr = new Error("fetch failed for https://abc123.cloud.qdrant.io:6333?api_key=secret-token-xyz");
  fakeErr.cause = { code: "ECONNRESET", message: "read ECONNRESET at https://abc123.cloud.qdrant.io:6333" };

  const status = await checkQdrantStartupHealth({
    client: {
      getCollections: async () => {
        throw fakeErr;
      },
    },
    timeoutMs: 1000,
    logger: fakeLogger,
  });

  assert.equal(status.status, "unreachable");
  assert.ok(status.reason.includes("ECONNRESET"));
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes("MEMORY HEALTH WARNING"));
  assert.ok(!warnings[0].includes("abc123.cloud.qdrant.io"), "Must redact Qdrant host");
  assert.ok(!warnings[0].includes("secret-token-xyz"), "Must never print API key");
});

await test("checkQdrantStartupHealth sets status to ok when Qdrant responds", async () => {
  const logs = [];
  const fakeLogger = {
    log: (msg) => logs.push(String(msg)),
    warn: () => {},
  };

  const status = await checkQdrantStartupHealth({
    client: {
      getCollections: async () => ({ collections: [{ name: "first_cluster" }] }),
    },
    timeoutMs: 1000,
    logger: fakeLogger,
  });

  assert.equal(status.status, "ok");
  assert.equal(status.reason, null);
  assert.equal(getMemoryHealthStatus().status, "ok");
  assert.ok(logs.some((l) => l.includes("MEMORY HEALTH")));
});

await test("Express /health and / expose memory health status without secrets", async () => {
  process.env.VERCEL = "1"; // import app cleanly without binding PORT 5000
  const { default: app } = await import("../index.js");

  await checkQdrantStartupHealth({
    client: {
      getCollections: async () => {
        const err = new Error("read ECONNRESET");
        err.cause = { code: "ECONNRESET", message: "read ECONNRESET" };
        throw err;
      },
    },
    logger: { log: () => {}, warn: () => {} },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const resHealth = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(resHealth.status, 200);
    const bodyHealth = await resHealth.json();
    assert.equal(bodyHealth.status, "online");
    assert.equal(bodyHealth.memory, "unreachable");
    assert.ok(bodyHealth.memoryDetails?.reason?.includes("ECONNRESET"));
    assert.ok(!JSON.stringify(bodyHealth).includes(".cloud.qdrant.io"), "/health must never leak cluster host");

    const resRoot = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(resRoot.status, 200);
    const bodyRoot = await resRoot.json();
    assert.equal(bodyRoot.memory, "unreachable");

    // Verify /health exposes per-slot Groq key status (ok / cooldown / invalid) without any key material
    const origK1 = process.env.GROQ_API_KEY;
    const origK2 = process.env.GROQ_API_KEY2;
    try {
      groqKeyManager.resetKeyHealth();
      process.env.GROQ_API_KEY = "gsk_super_secret_health_slot_1";
      process.env.GROQ_API_KEY2 = "gsk_super_secret_health_slot_2";

      let r = await fetch(`http://127.0.0.1:${port}/health`);
      let b = await r.json();
      assert.deepEqual(
        b.groqKeys.map((k) => ({ slot: k.slot, status: k.status })),
        [
          { slot: 1, status: "ok" },
          { slot: 2, status: "ok" },
        ]
      );
      assert.ok(!JSON.stringify(b).includes("gsk_super_secret"), "/health must never leak Groq keys");

      groqKeyManager.markKeyUnhealthy("gsk_super_secret_health_slot_1", { slot: 1, status: 401, reason: "auth_error" });
      groqKeyManager.markKeyCooldown("gsk_super_secret_health_slot_2", { slot: 2, status: 429, reason: "rate_limit" });

      r = await fetch(`http://127.0.0.1:${port}/health`);
      b = await r.json();
      assert.deepEqual(
        b.groqKeys.map((k) => ({ slot: k.slot, status: k.status })),
        [
          { slot: 1, status: "invalid" },
          { slot: 2, status: "cooldown" },
        ]
      );
      assert.ok(!JSON.stringify(b).includes("gsk_super_secret"), "/health must never leak Groq keys");
    } finally {
      groqKeyManager.resetKeyHealth();
      if (origK1 !== undefined) process.env.GROQ_API_KEY = origK1;
      else delete process.env.GROQ_API_KEY;
      if (origK2 !== undefined) process.env.GROQ_API_KEY2 = origK2;
      else delete process.env.GROQ_API_KEY2;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    delete process.env.VERCEL;
  }
});

console.log(`\n📊 ITEM 4 UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
