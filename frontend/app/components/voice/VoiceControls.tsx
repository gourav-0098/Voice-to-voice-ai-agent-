"use client";

import { Button } from "../ui/Button";

export interface VoiceControlsProps {
  isStarted: boolean;
  listening: boolean;
  isAiSpeaking: boolean;
  handsFree: boolean;
  onToggleListening: () => void;
  onStopAiSpeaking: () => void;
  onToggleHandsFree: (v: boolean) => void;
}

export function VoiceControls({
  isStarted,
  listening,
  isAiSpeaking,
  handsFree,
  onToggleListening,
  onStopAiSpeaking,
  onToggleHandsFree,
}: VoiceControlsProps) {
  return (
    <div className="mt-4 flex flex-col items-center justify-center gap-2 sm:flex-row w-full max-w-md">
      <button
        type="button"
        disabled={!isStarted}
        onClick={onToggleListening}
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
          onClick={onStopAiSpeaking}
          className="w-full rounded-2xl border border-red-500/40 bg-red-500/10 px-5 py-3.5 text-xs font-semibold text-red-500 transition hover:bg-red-500/20 active:scale-95 dark:text-red-400 sm:w-auto sm:rounded-full"
        >
          ⏹ Stop AI
        </button>
      )}

      <button
        type="button"
        onClick={() => onToggleHandsFree(!handsFree)}
        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${handsFree ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" : "border-slate-200 bg-white/60 text-slate-500 hover:text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:text-white"}`}
        title="Automatically reopen the mic after speaking"
      >
        <span>🤟</span>
        <span className="hidden sm:inline">{handsFree ? "Hands-free on" : "Hands-free off"}</span>
      </button>
    </div>
  );
}
