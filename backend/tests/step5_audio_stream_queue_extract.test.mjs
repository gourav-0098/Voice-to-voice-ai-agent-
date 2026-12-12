import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Step 5: AudioStreamQueue is extracted to frontend/app/voice/utils/audioStreamQueue.ts and imported by page.tsx", () => {
  const queueSrc = fs.readFileSync(path.resolve("frontend/app/voice/utils/audioStreamQueue.ts"), "utf8");
  const pageSrc = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  assert.ok(queueSrc.includes("export class AudioStreamQueue"));
  assert.ok(pageSrc.includes('import { AudioStreamQueue } from "./utils/audioStreamQueue"'));
  assert.equal(pageSrc.includes("class AudioStreamQueue"), false);
});
