import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Step 5C: useVoiceSpeechRecognition hook is extracted and preserves Smart VAD and error handling", () => {
  const hookSrc = fs.readFileSync(path.resolve("frontend/app/voice/hooks/useVoiceSpeechRecognition.ts"), "utf8");
  const pageSrc = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  assert.ok(hookSrc.includes("export function useVoiceSpeechRecognition"));
  assert.ok(hookSrc.includes("isAiSpeakingRef.current"));
  assert.ok(hookSrc.includes("not-allowed"));
  assert.ok(pageSrc.includes('import { useVoiceSpeechRecognition } from "./hooks/useVoiceSpeechRecognition"'));
  assert.ok(pageSrc.includes("const createRecognition = useVoiceSpeechRecognition({"));
});
