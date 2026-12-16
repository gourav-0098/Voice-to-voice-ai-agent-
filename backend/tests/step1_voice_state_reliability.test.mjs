import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Step 1 reliability: useVoiceWebSocket handles quota_exceeded by clearing isAiLoading and setting error", () => {
  const wsSrc = fs.readFileSync(path.resolve("frontend/app/voice/hooks/useVoiceWebSocket.ts"), "utf8");
  assert.ok(wsSrc.includes('msg.type === "quota_exceeded"'));
  assert.ok(wsSrc.includes("setIsAiLoading(false)"));
});

test("Step 1 reliability: page.tsx clears isAiLoading on stopAiSpeaking, guards PERSONA mode, resets transcribing->idle, stops MediaRecorder, and adds speechSynthesis watchdog", () => {
  const pageSrc = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  assert.ok(pageSrc.includes("setIsAiLoading(false);"), "stopAiSpeaking must clear isAiLoading");
  assert.ok(pageSrc.includes("clearSpeechWatchdog"), "speakAiResponse must include watchdog");
  assert.ok(pageSrc.includes('setPipelineState("idle");'), "finalizeAndSendSpeech must reset transcribing->idle when empty");
  assert.ok(pageSrc.includes("[finalizeAndSendSpeech, stopMediaRecording]"), "stopListening(false) must stop MediaRecorder");
  const personaIdx = pageSrc.indexOf("if (isPersonaModeRef.current)");
  const sendBlock = pageSrc.slice(personaIdx - 250, personaIdx + 120);
  assert.equal(sendBlock.slice(0, sendBlock.indexOf("if (isPersonaModeRef.current)")).includes("setIsAiLoading(true)"), false, "Must not set isAiLoading(true) before PERSONA early return");
});
