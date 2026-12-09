import test from "node:test";
import assert from "node:assert/strict";
import { isAuthorizedBehaviorLabRequest } from "../services/behaviorLabAuth.js";
import { globalLimiter, voiceLimiter } from "../middleware/security.js";

test("isAuthorizedBehaviorLabRequest: rejects client x-behavior-lab and lab_* headers in production without secret", () => {
  const req = {
    headers: {
      "x-behavior-lab": "true",
      "x-guest-id": "lab_attacker_123",
    },
  };
  assert.equal(
    isAuthorizedBehaviorLabRequest(req, { env: { NODE_ENV: "production" } }),
    false
  );
});

test("isAuthorizedBehaviorLabRequest: rejects dev headers in production even if ALLOW_DEV_BEHAVIOR_LAB_HEADERS=true", () => {
  const req = {
    headers: {
      "x-behavior-lab": "true",
      "x-guest-id": "lab_attacker_123",
    },
  };
  assert.equal(
    isAuthorizedBehaviorLabRequest(req, {
      env: { NODE_ENV: "production", ALLOW_DEV_BEHAVIOR_LAB_HEADERS: "true" },
    }),
    false
  );
});

test("isAuthorizedBehaviorLabRequest: authorizes with matching x-behavior-lab-secret via timingSafeEqual in any env", () => {
  const secret = "super-secret-eval-token-12345";
  const validReq = { headers: { "x-behavior-lab-secret": secret } };
  const wrongSecretReq = { headers: { "x-behavior-lab-secret": "super-secret-eval-token-99999" } };
  const wrongLenReq = { headers: { "x-behavior-lab-secret": "short" } };

  assert.equal(
    isAuthorizedBehaviorLabRequest(validReq, {
      env: { NODE_ENV: "production", BEHAVIOR_LAB_SECRET: secret },
    }),
    true
  );
  assert.equal(
    isAuthorizedBehaviorLabRequest(wrongSecretReq, {
      env: { NODE_ENV: "production", BEHAVIOR_LAB_SECRET: secret },
    }),
    false
  );
  assert.equal(
    isAuthorizedBehaviorLabRequest(wrongLenReq, {
      env: { NODE_ENV: "production", BEHAVIOR_LAB_SECRET: secret },
    }),
    false
  );
});

test("isAuthorizedBehaviorLabRequest: requires explicit ALLOW_DEV_BEHAVIOR_LAB_HEADERS=true in non-production", () => {
  const req = {
    headers: {
      "x-behavior-lab": "true",
      "x-guest-id": "lab_local_1",
    },
  };
  assert.equal(
    isAuthorizedBehaviorLabRequest(req, { env: { NODE_ENV: "development" } }),
    false
  );
  assert.equal(
    isAuthorizedBehaviorLabRequest(req, {
      env: { NODE_ENV: "development", ALLOW_DEV_BEHAVIOR_LAB_HEADERS: "true" },
    }),
    true
  );
});

test("security limiters: globalLimiter and voiceLimiter exist as middleware functions", () => {
  assert.equal(typeof globalLimiter, "function");
  assert.equal(typeof voiceLimiter, "function");
});
