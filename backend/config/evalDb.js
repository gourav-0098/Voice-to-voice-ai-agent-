/**
 * Isolated MongoDB URI resolution for evaluation and behavior-lab scripts.
 * Never falls back to MONGODB_URI or production database names, and never logs credentials.
 */

function parseMongoTarget(uri) {
  const raw = String(uri || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const dbName = parsed.pathname.replace(/^\/+/, "") || "chatly_db";
    return {
      host: parsed.host.toLowerCase(),
      dbName: dbName.toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function resolveEvalMongoUri({ env = process.env } = {}) {
  const evalUri = String(env.MONGODB_EVAL_URI || "").trim();
  if (!evalUri) {
    throw new Error(
      "MONGODB_EVAL_URI is required for evaluation DB access (refusing to fall back to MONGODB_URI)."
    );
  }

  const evalTarget = parseMongoTarget(evalUri);
  if (!evalTarget) {
    throw new Error("MONGODB_EVAL_URI is not a valid MongoDB URI.");
  }

  const prodUri = String(env.MONGODB_URI || "").trim();
  if (prodUri) {
    if (evalUri === prodUri) {
      throw new Error(
        "MONGODB_EVAL_URI must not be identical to MONGODB_URI (production DB isolation violation)."
      );
    }
    const prodTarget = parseMongoTarget(prodUri);
    if (
      prodTarget &&
      prodTarget.host === evalTarget.host &&
      prodTarget.dbName === evalTarget.dbName
    ) {
      throw new Error(
        `MONGODB_EVAL_URI targets the same host and database (${evalTarget.dbName}) as MONGODB_URI.`
      );
    }
  }

  return evalUri;
}
