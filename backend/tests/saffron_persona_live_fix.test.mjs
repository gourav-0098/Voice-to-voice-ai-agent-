import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { GeminiLiveVoiceSession } from "../services/geminiLiveVoiceService.js";

test("GeminiLiveVoiceSession resolves Saffron Debater (andhbhakt) with PERSONA mode and POLITICAL_DISCUSSION label", () => {
  const session = new GeminiLiveVoiceSession({
    persona: "andhbhakt",
    voiceName: "Aoede",
    language: "hi",
  });

  const instruction = session._resolveSystemInstruction();
  assert.ok(instruction.includes("ANDHBHAKT / SAFFRON DEBATER"), "Expected Saffron Debater persona header");
  assert.ok(instruction.includes("POLITICAL_DISCUSSION"), "Expected POLITICAL_DISCUSSION intensity label");
  assert.ok(!instruction.includes("CURRENT LEVEL 1 (CASUAL_FRIEND)"), "Must not emit contradictory CASUAL_FRIEND label");
  assert.ok(
    !instruction.includes("[EVIDENCE & EPISTEMIC DISCIPLINE RULES]"),
    "Must not inject neutralizing epistemic rules into live PERSONA turns"
  );
});

test("geminiLiveWsHandler re-initializes session when persona, language, or voice changes with stale-event guard", () => {
  const src = fs.readFileSync(path.resolve("backend/services/geminiLiveWsHandler.js"), "utf8");
  assert.ok(src.includes("const personaChanged = Boolean(requestedPersona && requestedPersona !== activePersona);"));
  assert.ok(src.includes("const voiceChanged = Boolean(requestedVoice && requestedVoice !== activeVoice);"));
  assert.ok(src.includes("if (!personaChanged && !languageChanged && !voiceChanged) {"));
  assert.ok(src.includes("const isCurrent = () => session === sessionInstance;"));
  assert.ok(src.includes("closeSession();"));
  assert.ok(src.includes("let quotaChargedForSocket = false;"));
});

test("voice/page.tsx waits for prefsHydrated before auto-connecting /ws/live and skips /ws/live on Vercel", () => {
  const src = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  assert.ok(src.includes("const [prefsHydrated, setPrefsHydrated] = useState(false);"));
  assert.ok(src.includes("if (prefsHydrated && isStarted && useNativeGeminiLive) {"));
  assert.ok(src.includes("const useNativeGeminiLive = isPersonaMode && !isServerlessBackend;"));
  assert.ok(src.includes("setPrefsHydrated(true);"));

  const clientSrc = fs.readFileSync(path.resolve("frontend/app/voice/services/geminiLiveClient.ts"), "utf8");
  assert.ok(clientSrc.includes("if (this.isServerlessWsHost()) {"));
});
