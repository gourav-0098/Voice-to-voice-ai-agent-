"use client";

import VisualizerCanvas from "../../voice/components/VisualizerCanvas";

export interface VoiceOrbProps {
  pipelineState: "idle" | "listening" | "transcribing" | "synthesizing" | "speaking";
  analyserNode: AnalyserNode | null;
  isDark: boolean;
  selectedPersona: string;
  handsFree: boolean;
  isStarted: boolean;
  listening: boolean;
  isAiSpeaking: boolean;
  toggleListening: () => void;
  stopAiSpeaking: () => void;
  setHandsFree: (v: boolean) => void;
}

const PIPELINE_UI: Record<
  string,
  { label: string; color: string; chip: string; headline: string; hint: string }
> = {
  idle: {
    label: "Ready",
    color: "bg-emerald-500",
    chip: "border-slate-200 bg-white/70 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300",
    headline: "Ready when you are",
    hint: "Tap the mic or hold Space to start talking.",
  },
  listening: {
    label: "Listening",
    color: "bg-rose-500",
    chip: "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300",
    headline: "I'm listening…",
    hint: "Speak naturally — I'll answer when you pause. Barge-in is always on.",
  },
  transcribing: {
    label: "Transcribing",
    color: "bg-amber-400",
    chip: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300",
    headline: "Catching that…",
    hint: "Converting your voice into text.",
  },
  synthesizing: {
    label: "Thinking",
    color: "bg-sky-400",
    chip: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300",
    headline: "Thinking it through…",
    hint: "Searching, reasoning and preparing your answer.",
  },
  speaking: {
    label: "Speaking",
    color: "bg-emerald-400",
    chip: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    headline: "Chatly is speaking",
    hint: "Jump in anytime — just start talking to interrupt.",
  },
};

export function VoiceOrb({
  pipelineState,
  analyserNode,
  isDark,
  selectedPersona,
  handsFree,
  isStarted,
  listening,
  isAiSpeaking,
  toggleListening,
  stopAiSpeaking,
  setHandsFree,
}: VoiceOrbProps) {
  const isSaffronPersona = selectedPersona === "andhbhakt" || selectedPersona === "saffron";
  const pipelineUi = PIPELINE_UI[pipelineState];

  const orbTheme =
    pipelineState === "listening"
      ? { gradient: "from-rose-500 via-red-500 to-orange-500", glow: "shadow-[0_0_90px_-12px_rgba(244,63,94,0.75)]" }
      : pipelineState === "speaking"
      ? isSaffronPersona
        ? { gradient: "from-amber-500 via-orange-500 to-rose-500", glow: "shadow-[0_0_90px_-12px_rgba(245,158,11,0.75)]" }
        : { gradient: "from-emerald-500 via-teal-400 to-cyan-400", glow: "shadow-[0_0_90px_-12px_rgba(16,185,129,0.75)]" }
      : pipelineState === "synthesizing"
      ? { gradient: "from-sky-500 via-cyan-400 to-blue-500", glow: "shadow-[0_0_80px_-14px_rgba(14,165,233,0.7)]" }
      : pipelineState === "transcribing"
      ? { gradient: "from-amber-500 via-yellow-400 to-orange-400", glow: "shadow-[0_0_80px_-14px_rgba(245,158,11,0.7)]" }
      : isSaffronPersona
      ? { gradient: "from-amber-500/80 via-orange-500/70 to-rose-500/60", glow: "shadow-[0_0_60px_-18px_rgba(245,158,11,0.55)]" }
      : { gradient: "from-emerald-500/90 via-teal-400/80 to-cyan-400/70", glow: "shadow-[0_0_60px_-18px_rgba(16,185,129,0.55)]" };

  const orbEmoji =
    pipelineState === "listening"
      ? "🔴"
      : pipelineState === "speaking"
      ? isSaffronPersona
        ? "🚩"
        : "💚"
      : pipelineState === "synthesizing"
      ? "🧠"
      : pipelineState === "transcribing"
      ? "📝"
      : isSaffronPersona
      ? "🚩"
      : "🎙️";

  return (
    <section className="relative z-10 flex flex-col items-center justify-center w-full max-w-4xl mx-auto p-4 sm:p-6">
      <div className="relative z-10 flex flex-col p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2 w-full max-w-md">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] ${pipelineUi.chip}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${pipelineUi.color}`} />
              {pipelineUi.label}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setHandsFree(!handsFree)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${handsFree ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" : "border-slate-200 bg-white/60 text-slate-500 hover:text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:text-white"}`}
            title="Automatically reopen the mic after speaking"
          >
            <span>🤟</span>
            <span className="hidden sm:inline">{handsFree ? "Hands-free on" : "Hands-free off"}</span>
          </button>
        </div>

        <div className="relative mx-auto my-4 flex h-[280px] w-[280px] items-center justify-center sm:my-5 sm:h-[300px] sm:w-[300px]">
          <span className="orb-ring" />
          <span className={`absolute inset-6 rounded-full border ${isDark ? "border-white/[0.05]" : "border-slate-200/70"}`} />
          <span
            className={`absolute inset-2 rounded-full border ${pipelineState === "listening" ? "animate-pulse border-rose-500/20" : pipelineState === "speaking" ? "animate-pulse border-emerald-500/20" : "border-transparent"}`}
            style={{ animationDuration: "2.4s" }}
          />
          <VisualizerCanvas
            state={pipelineState}
            analyserNode={analyserNode}
            isDark={isDark}
            size={280}
            personaMode={selectedPersona}
          />
          <div
            className={`relative z-10 flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-tr text-white transition-all duration-300 sm:h-28 sm:w-28 ${orbTheme.gradient} ${orbTheme.glow} ${listening || isAiSpeaking ? "scale-105" : ""} ${pipelineState === "synthesizing" ? "animate-pulse" : ""}`}
          >
            <span className="absolute inset-0 rounded-full ring-1 ring-inset ring-white/30" />
            <span className="select-none text-3xl sm:text-4xl">{orbEmoji}</span>
          </div>
        </div>

        <div className="text-center">
          <p className={`shimmer-text text-sm font-semibold sm:text-base ${isDark ? "text-zinc-100" : "text-slate-900"}`}>{pipelineUi.headline}</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-slate-500 dark:text-zinc-400">{pipelineUi.hint}</p>
        </div>

        <div className="mt-4 flex flex-col items-center justify-center gap-2 sm:flex-row w-full max-w-md">
          <button
            type="button"
            disabled={!isStarted}
            onClick={toggleListening}
            className={`w-full touch-manipulation select-none rounded-2xl px-6 py-3.5 text-sm font-semibold shadow-lg transition-all duration-150 active:scale-[0.97] sm:w-auto sm:rounded-full ${!isStarted ? "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-500 opacity-60 dark:border-white/5 dark:bg-white/5 dark:text-zinc-600" : listening ? "border border-rose-500 bg-rose-600 text-white shadow-rose-600/30 hover:bg-rose-700" : isAiSpeaking ? "border border-amber-500/50 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300" : "bg-gradient-to-r from-emerald-400 via-teal-400 to-cyan-400 text-black shadow-emerald-500/20 hover:brightness-110"}`}
          >
            <span className="flex items-center justify-center gap-2">
              <span className="text-base">{listening ? "⏹️" : "🎙️"}</span>
              <span>{listening ? "Stop & send" : isAiSpeaking ? "Barge in & speak" : "Start speaking"}</span>
            </span>
          </button>

          {isAiSpeaking && (
            <button
              type="button"
              onClick={stopAiSpeaking}
              className="w-full rounded-2xl border border-red-500/40 bg-red-500/10 px-5 py-3.5 text-xs font-semibold text-red-500 transition hover:bg-red-500/20 active:scale-95 dark:text-red-400 sm:w-auto sm:rounded-full"
            >
              ⏹ Stop AI
            </button>
          )}
        </div>

        <p className="mt-2 text-center text-[10px] text-slate-500 dark:text-zinc-400">
          Hold <kbd className="rounded-sm border border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 px-1 py-0.5 text-xs font-mono">Space</kbd>
          to push-to-talk &nbsp;•&nbsp; <kbd className="rounded-sm border border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 px-1 py-0.5 text-xs font-mono">Esc</kbd>
          to interrupt &nbsp;•&nbsp; <kbd className="rounded-sm border border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 px-1 py-0.5 text-xs font-mono">M</kbd>
          to mute
        </p>
      </div>
    </section>
  );
}