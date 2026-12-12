import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Step 5B: useVoiceWebSocket hook is extracted and preserves /ws/voice, Vercel SSE fallback, and turn_complete/done deduplication", () => {
  const hookSrc = fs.readFileSync(path.resolve("frontend/app/voice/hooks/useVoiceWebSocket.ts"), "utf8");
  const pageSrc = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  assert.ok(hookSrc.includes("export function useVoiceWebSocket"));
  assert.ok(hookSrc.includes("/ws/voice"));
  assert.ok(hookSrc.includes("vercel.app"));
  assert.ok(hookSrc.includes("wsTurnCompletedRef.current"));
  assert.ok(pageSrc.includes('import { useVoiceWebSocket } from "./hooks/useVoiceWebSocket"'));
  assert.ok(pageSrc.includes("useVoiceWebSocket({"));
});
