export interface VoiceTurnMetrics {
  mode: "PERSONA" | "RESEARCH";
  turnStartMs: number;
  firstAudioMs?: number;
  interruptStartMs?: number;
  silenceMs?: number;
  ttsSource?: string;
}

export function createVoiceLatencyLogger() {
  let current: VoiceTurnMetrics | null = null;
  return {
    startTurn(mode: "PERSONA" | "RESEARCH") {
      current = { mode, turnStartMs: performance.now() };
    },
    markFirstAudio(ttsSource?: string) {
      if (!current) return null;
      current.firstAudioMs = Math.round(performance.now() - current.turnStartMs);
      if (ttsSource) current.ttsSource = ttsSource;
      console.info(`[VOICE_METRIC] mode=${current.mode} ttfaMs=${current.firstAudioMs} ttsSource=${current.ttsSource || "unknown"}`);
      return current.firstAudioMs;
    },
    markInterruptStart() {
      if (!current) return;
      current.interruptStartMs = performance.now();
    },
    markSilence() {
      if (!current || !current.interruptStartMs) return null;
      current.silenceMs = Math.round(performance.now() - current.interruptStartMs);
      console.info(`[VOICE_METRIC] mode=${current.mode} interruptToSilenceMs=${current.silenceMs}`);
      return current.silenceMs;
    },
  };
}
