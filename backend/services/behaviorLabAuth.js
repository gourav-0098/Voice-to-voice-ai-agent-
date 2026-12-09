import crypto from "node:crypto";

/**
 * Constant-time string comparison that safely handles mismatched lengths.
 */
function safeTimingEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Centralized server-side authorization for Behavior-Lab requests.
 *
 * - In production (NODE_ENV === "production"), requires BEHAVIOR_LAB_SECRET to be set
 *   and matched by the `x-behavior-lab-secret` request header using crypto.timingSafeEqual.
 *   Fails closed if BEHAVIOR_LAB_SECRET is missing or empty.
 * - Neither `x-behavior-lab: true` nor `x-guest-id: lab_*` alone grants privileges.
 * - In non-production, if BEHAVIOR_LAB_SECRET is set, it is still required. Otherwise,
 *   legacy header-based dev testing requires explicit ALLOW_DEV_BEHAVIOR_LAB_HEADERS=true
 *   (secure default: false).
 */
export function isAuthorizedBehaviorLabRequest(req, { env = process.env } = {}) {
  if (!req || !req.headers) return false;

  const configuredSecret = typeof env.BEHAVIOR_LAB_SECRET === "string" ? env.BEHAVIOR_LAB_SECRET.trim() : "";
  const isProd = String(env.NODE_ENV || "").trim().toLowerCase() === "production";

  if (configuredSecret) {
    const rawHeader = req.headers["x-behavior-lab-secret"];
    const providedSecret = typeof rawHeader === "string" ? rawHeader.trim() : "";
    if (!providedSecret) return false;
    return safeTimingEqual(providedSecret, configuredSecret);
  }

  // Fail closed in production when BEHAVIOR_LAB_SECRET is missing
  if (isProd) {
    return false;
  }

  // Non-production without BEHAVIOR_LAB_SECRET: require explicit opt-in flag
  const allowDevHeaders = String(env.ALLOW_DEV_BEHAVIOR_LAB_HEADERS || "").trim().toLowerCase() === "true";
  if (!allowDevHeaders) {
    return false;
  }

  const rawGuestId = typeof req.headers["x-guest-id"] === "string" ? req.headers["x-guest-id"] : "";
  return req.headers["x-behavior-lab"] === "true" || rawGuestId.startsWith("lab_");
}

export default {
  isAuthorizedBehaviorLabRequest,
};
