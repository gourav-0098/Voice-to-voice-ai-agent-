import test from "node:test";
import assert from "node:assert/strict";
import { resolveEvalMongoUri } from "../config/evalDb.js";

test("resolveEvalMongoUri: fails closed when MONGODB_EVAL_URI is missing", () => {
  assert.throws(
    () => resolveEvalMongoUri({ env: { MONGODB_URI: "mongodb+srv://user:pass@cluster.example.net/chatly_db" } }),
    /MONGODB_EVAL_URI is required/
  );
});

test("resolveEvalMongoUri: rejects identical URI or same host+db as MONGODB_URI without leaking credentials", () => {
  const prodUri = "mongodb+srv://secretuser:secretpass@cluster0.example.net/chatly_db?retryWrites=true";
  let caught;
  try {
    resolveEvalMongoUri({
      env: {
        MONGODB_URI: prodUri,
        MONGODB_EVAL_URI: "mongodb+srv://otheruser:otherpass@cluster0.example.net/chatly_db",
      },
    });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught);
  assert.match(caught.message, /same host and database/i);
  assert.equal(caught.message.includes("secretpass"), false);
  assert.equal(caught.message.includes("otherpass"), false);
});

test("resolveEvalMongoUri: allows separate database on same or different host", () => {
  const prodUri = "mongodb+srv://user:pass@cluster0.example.net/chatly_db";
  const evalUri = "mongodb+srv://user:pass@cluster0.example.net/chatly_eval_db";
  assert.equal(
    resolveEvalMongoUri({ env: { MONGODB_URI: prodUri, MONGODB_EVAL_URI: evalUri } }),
    evalUri
  );
});
