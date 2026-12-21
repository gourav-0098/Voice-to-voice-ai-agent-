"use client";

import React from "react";
import VisualizerCanvas, { VisualizerState, normalizeVisualizerState } from "./VisualizerCanvas";

interface QuickPromptItem {
  label: string;
  prompt: string;
}

interface PersonaVoiceStageProps {
  pipelineState: VisualizerState;
  pipelineUi: {
    label: string;
    color: string;
    chip: string;
    headline: string;
    hint: string;
  };
  analyserNode: AnalyserNode | null;
  isDark: boolean;
  isStarted: boolean;
  effectiveListening: boolean;
  effectiveAiSpeaking: boolean;
  voiceMuted: boolean;
  volume: number;
  handsFree: boolean;
  personaLabel: string;
  connectionLabel: string;
  interimText: string;
  aiResponse: string;
  showSubtitles: boolean;
  quickPrompts: QuickPromptItem[];
  onToggleListening: () => void;
  onStopAiSpeaking: () => void;
  onToggleMute: () => void;
  onVolumeChange: (val: number) => void;
  onToggleHandsFree: () => void;
  onSendQuickPrompt: (prompt: string) => void;
  onRetryConnection?: () => void;
}

export function PersonaVoiceStage({
  pipelineState,
  pipelineUi,
  analyserNode,
  isDark,
  isStarted,
  effectiveListening,
  effectiveAiSpeaking,
  voiceMuted,
  volume,
  handsFree,
  personaLabel,
  connectionLabel,
  interimText,
  aiResponse,
  showSubtitles,
  quickPrompts,
  onToggleListening,
  onStopAiSpeaking,
  onToggleMute,
  onVolumeChange,
  onToggleHandsFree,
  onSendQuickPrompt,
  onRetryConnection,
}: PersonaVoiceStageProps) {
  const norm = normalizeVisualizerState(pipelineState);

  return (
    <section className="va-card relative flex w-full flex-col items-center overflow-hidden px-4 py-6 sm:px-8 sm:py-8">
      <div aria-hidden className="va-backdrop-dots pointer-events-none absolute inset-0 opacity-35" />

      {/* Top Stage Meta Row */}
      <div className="relative z-10 flex w-full flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] ${pipelineUi.chip}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${pipelineUi.color}`} />
            {pipelineUi.label}
          </span>
          <span className="truncate text-[11px] text-[var(--va-ink-muted)]">
            {connectionLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleHandsFree}
          aria-pressed={handsFree}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
            handsFree
              ? "border-[var(--va-accent)]/40 bg-[var(--va-accent)]/10 text-[var(--va-accent)]"
              : "border-[var(--va-border)] bg-[var(--va-surface)] text-[var(--va-ink-muted)] hover:text-[var(--va-ink)]"
          }`}
          title="Automatically resume listening after Chatly finishes speaking"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${handsFree ? "bg-[var(--va-accent)]" : "bg-slate-400"}`} />
          <span>{handsFree ? "Hands-free on" : "Hands-free off"}</span>
        </button>
      </div>

      {/* Central Projected Silk Mesh Acoustic Veil */}
      <div className="relative z-10 my-5 flex w-full items-center justify-center sm:my-7">
        <div className="relative flex h-[176px] w-full max-w-[520px] items-center justify-center sm:h-[236px]">
          <VisualizerCanvas
            state={pipelineState}
            analyserNode={analyserNode}
            isDark={isDark}
            width={520}
            height={236}
          />
        </div>
      </div>

      {/* State Headline & Guidance */}
      <div className="relative z-10 max-w-md text-center">
        <h2 className="va-serif text-xl font-semibold tracking-tight text-[var(--va-ink)] sm:text-2xl">
          {pipelineUi.headline}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--va-ink-muted)] sm:text-sm">
          {pipelineUi.hint}
        </p>

        {(norm === "disconnected" || norm === "error") && onRetryConnection && (
          <button
            type="button"
            onClick={onRetryConnection}
            className="va-btn-secondary mt-3 px-4 py-1.5 text-xs font-medium cursor-pointer"
          >
            Reconnect Live Session
          </button>
        )}
      </div>

      {/* Primary Studio Controls */}
      <div className="relative z-10 mt-5 flex w-full max-w-md flex-col items-center gap-3">
        <div className="flex w-full flex-col items-center justify-center gap-2 sm:flex-row">
          <button
            type="button"
            disabled={!isStarted}
            onClick={onToggleListening}
            className={`w-full touch-manipulation select-none rounded-full px-6 py-3 text-sm font-semibold transition active:scale-[0.98] sm:w-auto cursor-pointer ${
              !isStarted
                ? "cursor-not-allowed border border-[var(--va-border)] bg-[var(--va-surface-muted)] text-[var(--va-ink-muted)] opacity-60"
                : effectiveListening
                ? "border border-rose-500 bg-rose-600 text-white hover:bg-rose-700"
                : effectiveAiSpeaking
                ? "border border-amber-500/50 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                : "va-btn-primary"
            }`}
          >
            {effectiveListening
              ? "Stop & send"
              : effectiveAiSpeaking
              ? "Barge in & speak"
              : "Start speaking"}
          </button>

          {effectiveAiSpeaking && (
            <button
              type="button"
              onClick={onStopAiSpeaking}
              className="w-full rounded-full border border-rose-500/40 bg-rose-500/10 px-5 py-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300 sm:w-auto cursor-pointer"
            >
              Interrupt
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={voiceMuted}
            className="w-full rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] px-4 py-3 text-xs font-medium text-[var(--va-ink)] transition hover:bg-[var(--va-surface-muted)] sm:w-auto cursor-pointer"
            title={voiceMuted ? "Unmute AI voice" : "Mute AI voice"}
          >
            {voiceMuted || volume === 0 ? "Unmute" : "Mute"}
          </button>
        </div>

        {/* Compact Volume & Shortcut Strip */}
        <div className="flex w-full items-center gap-3 rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface-muted)]/60 px-3.5 py-2">
          <span className="text-[11px] font-medium text-[var(--va-ink-muted)]">Vol</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={voiceMuted ? 0 : volume}
            onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-slate-300 accent-[var(--va-accent)] dark:bg-zinc-700"
            aria-label="AI voice volume"
          />
          <span className="w-9 text-right font-mono text-[11px] text-[var(--va-ink-muted)]">
            {Math.round((voiceMuted ? 0 : volume) * 100)}%
          </span>
        </div>

        <p className="text-center text-[11px] text-[var(--va-ink-muted)]">
          Hold <kbd className="rounded border border-[var(--va-border)] bg-[var(--va-surface)] px-1.5 py-0.5 font-mono text-[10px]">Space</kbd> talk
          {" · "}
          <kbd className="rounded border border-[var(--va-border)] bg-[var(--va-surface)] px-1.5 py-0.5 font-mono text-[10px]">M</kbd> mute
          {" · "}
          <kbd className="rounded border border-[var(--va-border)] bg-[var(--va-surface)] px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> interrupt
        </p>
      </div>

      {/* Live Subtitles in Voice-Only Mode */}
      {showSubtitles && (interimText || aiResponse) && (
        <div className="relative z-10 mt-4 w-full max-w-md rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface-muted)]/70 p-3.5 text-left">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--va-accent)]">
            {interimText ? "You" : "Chatly"}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--va-ink)]">
            {interimText || aiResponse}
          </p>
        </div>
      )}

      {/* Subtle Persona Disclosure + Quick Starters */}
      <div className="relative z-10 mt-5 flex w-full flex-col items-center gap-3 border-t border-[var(--va-border)] pt-4">
        <div className="flex w-full gap-1.5 overflow-x-auto pb-1">
          {quickPrompts.slice(0, 4).map((item, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onSendQuickPrompt(item.prompt)}
              className="shrink-0 rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] px-3 py-1.5 text-xs font-medium text-[var(--va-ink-muted)] transition hover:border-[var(--va-accent)] hover:text-[var(--va-ink)] cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] font-medium text-[var(--va-ink-muted)]">
          {personaLabel} · AI character, one-sided by design
        </p>
      </div>
    </section>
  );
}
