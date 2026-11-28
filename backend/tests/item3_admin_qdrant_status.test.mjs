/**
 * Item 3 Unit Tests: admin.js Qdrant Health Status Reporting
 * backend/tests/item3_admin_qdrant_status.test.mjs
 */

import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { resolveQdrantAdminStats } from "../routes/admin.js";
import { checkQdrantStartupHealth, getMemoryHealthStatus } from "../services/memoryService.js";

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

console.log("🧪 RUNNING ITEM 3 ADMIN QDRANT STATUS UNIT TESTS\n");

await test("resolveQdrantAdminStats never reports 'connected' on Qdrant error and uses getMemoryHealthStatus", async () => {
  const err = new Error("read ECONNRESET at https://abc.cloud.qdrant.io:6333");
  err.cause = { code: "ECONNRESET", message: "read ECONNRESET" };

  // Seed memory health state to ok first so we also test transition to unreachable on failure
  await checkQdrantStartupHealth({
    client: { getCollections: async () => ({ collections: [] }) },
    logger: { log: () => {}, warn: () => {} },
  });
  assert.equal(getMemoryHealthStatus().status, "ok");

  const stats = await resolveQdrantAdminStats({
    client: {
      getCollection: async () => {
        throw err;
      },
      getCollections: async () => {
        throw err;
      },
    },
  });

  assert.notEqual(stats.qdrantStatus, "connected");
  assert.equal(stats.qdrantStatus, "unreachable");
  assert.equal(stats.qdrantPoints, 0);
  assert.equal(getMemoryHealthStatus().status, "unreachable");
  assert.ok(!JSON.stringify(stats).includes("abc.cloud.qdrant.io"), "Must redact Qdrant host");
});

await test("resolveQdrantAdminStats reports healthy status and point count when Qdrant responds", async () => {
  const stats = await resolveQdrantAdminStats({
    client: {
      getCollection: async () => ({ status: "green", points_count: 142 }),
    },
    getHealthStatus: () => ({ status: "ok", checkedAt: "2026-11-28T00:00:00Z", reason: null }),
  });

  assert.equal(stats.qdrantStatus, "green");
  assert.equal(stats.qdrantPoints, 142);
  assert.equal(stats.memoryHealth.status, "ok");
});

await test("resolveQdrantAdminStats reflects getMemoryHealthStatus when no qdrantClient is configured", async () => {
  const offlineStats = await resolveQdrantAdminStats({
    client: null,
    getHealthStatus: () => ({ status: "unknown", checkedAt: null, reason: null }),
  });
  assert.equal(offlineStats.qdrantStatus, "offline");

  const unreachableStats = await resolveQdrantAdminStats({
    client: null,
    getHealthStatus: () => ({ status: "unreachable", checkedAt: "2026-11-28T00:00:00Z", reason: "Qdrant client not configured" }),
  });
  assert.equal(unreachableStats.qdrantStatus, "unreachable");
});

await test("GET /api/admin/stats reports unreachable instead of connected when Qdrant fails", async () => {
  process.env.VERCEL = "1";
  const prevSecret = process.env.JWT_SECRET;
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "test-admin-secret";
  }

  const origFindById = User.findById;
  const origCountDocuments = User.countDocuments;
  const origFind = User.find;

  User.findById = async (id) => ({
    _id: id,
    email: "admin@test.local",
    role: "admin",
  });
  User.countDocuments = async () => 2;
  User.find = async () => [
    { _id: "1", role: "admin", voiceCalls: [new Date()] },
    { _id: "2", role: "user", voiceCalls: [] },
  ];

  // Ensure shared memory health reflects unreachable state
  await checkQdrantStartupHealth({
    client: {
      getCollections: async () => {
        const e = new Error("fetch failed");
        e.cause = { code: "ECONNRESET", message: "socket reset" };
        throw e;
      },
    },
    logger: { log: () => {}, warn: () => {} },
  });

  const { default: app } = await import("../index.js");
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const token = jwt.sign({ id: "admin-1" }, process.env.JWT_SECRET, { algorithm: "HS256" });
    const res = await fetch(`http://127.0.0.1:${port}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "success");
    assert.notEqual(body.metrics.qdrantStatus, "connected");
    assert.equal(body.metrics.qdrantStatus, "unreachable");
    assert.equal(body.metrics.memoryHealth?.status, "unreachable");
    assert.ok(!JSON.stringify(body).includes(".cloud.qdrant.io"), "Must never leak cluster host");
  } finally {
    User.findById = origFindById;
    User.countDocuments = origCountDocuments;
    User.find = origFind;
    await new Promise((resolve) => server.close(resolve));
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
    delete process.env.VERCEL;
  }
});

console.log(`\n📊 ITEM 3 ADMIN QDRANT STATUS UNIT TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
process.exit(failed > 0 ? 1 : 0);
