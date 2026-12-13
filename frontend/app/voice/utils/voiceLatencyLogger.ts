export interface VoiceTurnMetrics {
  mode: "PERSONA" | "RESEARCH";
  turnStartMs: number;
  speechEndMs?: number;
  researchStartMs?: number;
  researchReadyMs?: number;
  ttsStartMs?: number;
  firstServerAudioMs?: number;
  firstBrowserChunkMs?: number;
  playbackStartMs?: number;
  interruptStartMs?: number;
  silenceMs?: number;
  ttsSource?: "deepgram" | "sarvam" | "edge" | "none" | "browser_speech_synthesis";
}

function isLatencyDebugEnabled(explicit?: boolean): boolean {
  if (typeof explicit === "boolean") return explicit;
  if (typeof window !== "undefined") {
    try {
      if (window.localStorage?.getItem("chatly_debug_latency") === "true") return true;
    } catch (_) {}
  }
  return typeof process !== "undefined" && process.env?.NODE_ENV !== "production";
}

/**
 * Privacy-safe latency logger: records numeric timestamps and provider names only
 * (never conversation text, API keys, auth headers, or PII).
 */
export function createVoiceLatencyLogger({ debug }: { debug?: boolean } = {}) {
  let current: VoiceTurnMetrics | null = null;
  const enabled = isLatencyDebugEnabled(debug);

  return {
    startTurn(mode: "PERSONA" | "RESEARCH") {
      current = { mode, turnStartMs: performance.now(), speechEndMs: performance.now() };
    },
    markResearchStart() {
      if (current) current.researchStartMs = performance.now();
    },
    markResearchReady() {
      if (current) current.researchReadyMs = performance.now();
    },
    markTtsStart() {
      if (current) current.ttsStartMs = performance.now();
    },
    markFirstServerAudio(ttsSource?: VoiceTurnMetrics["ttsSource"]) {
      if (!current) return;
      current.firstServerAudioMs = performance.now();
      if (ttsSource) current.ttsSource = ttsSource;
    },
    markFirstBrowserChunk() {
      if (current) current.firstBrowserChunkMs = performance.now();
    },
    markFirstAudio(ttsSource?: VoiceTurnMetrics["ttsSource"]) {
      if (!current) return null;
      current.playbackStartMs = performance.now();
      if (ttsSource) current.ttsSource = ttsSource;
      const totalUserPerceivedTtfaMs = Math.round(current.playbackStartMs - (current.speechEndMs ?? current.turnStartMs));
      const researchMs = current.researchStartMs && current.researchReadyMs
        ? Math.round(current.researchReadyMs - current.researchStartMs)
        : null;
      const backendAudioMs = current.ttsStartMs && current.firstServerAudioMs
        ? Math.round(current.firstServerAudioMs - current.ttsStartMs)
        : null;
      if (enabled) {
        console.info(
          `[VOICE_METRIC] mode=${current.mode} totalTtfaMs=${totalUserPerceivedTtfaMs} researchMs=${researchMs ?? "n/a"} ttsProviderMs=${backendAudioMs ?? "n/a"} ttsSource=${current.ttsSource || "none"}`
        );
      }
      return totalUserPerceivedTtfaMs;
    },
    markInterruptStart() {
      if (current) current.interruptStartMs = performance.now();
    },
    markSilence() {
      if (!current || !current.interruptStartMs) return null;
      current.silenceMs = Math.round(performance.now() - current.interruptStartMs);
      if (enabled) {
        console.info(`[VOICE_METRIC] mode=${current.mode} interruptToSilenceMs=${current.silenceMs}`);
      }
      return current.silenceMs;
    },
  };
}
