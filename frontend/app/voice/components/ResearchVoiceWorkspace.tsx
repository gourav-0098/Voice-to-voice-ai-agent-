"use client";

import React, { useEffect, useMemo, useState } from "react";
import VisualizerCanvas, { VisualizerState } from "./VisualizerCanvas";
import { ThinkingStep } from "./ThinkingHUD";
import { FactCheckData } from "./FactCheckHUD";
import { GroundingDrawerData } from "./GroundingSourceDrawer";

export interface ResearchMessageItem {
  id: string;
  sender: "user" | "ai";
  text: string;
  spokenSummary?: string | null;
  timestamp: string | Date;
  audio?: string;
  model?: string;
  ragSource?: string | null;
  groundingDetails?: any;
  toolUsed?: any;
  factCheck?: FactCheckData | null;
  thinkingSteps?: ThinkingStep[];
}

interface QuickPromptItem {
  label: string;
  prompt: string;
}

interface ResearchVoiceWorkspaceProps {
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
  isAiLoading: boolean;
  effortLevel: string;
  interimText: string;
  messages: ResearchMessageItem[];
  currentThinkingSteps: ThinkingStep[];
  manualInput: string;
  copiedId: string | null;
  quickPrompts: QuickPromptItem[];
  chatScrollRef: React.RefObject<HTMLDivElement | null>;
  onManualInputChange: (val: string) => void;
  onSubmitText: (text: string) => void;
  onToggleListening: () => void;
  onStopAiSpeaking: () => void;
  onCopy: (text: string, id: string) => void;
  onReplaySummary: (msg: ResearchMessageItem) => void;
  onOpenGroundingDrawer: (data: GroundingDrawerData) => void;
  onOpenFactCheck: (data: FactCheckData) => void;
  onExportTranscript: () => void;
  onClearHistory: () => void;
}

function getSafePhaseLabel(phase?: string): string {
  if (!phase) return "Researching";
  if (phase.includes("PLAN")) return "Planning";
  if (phase.includes("TOOL")) return "Searching sources";
  if (phase.includes("EVAL") || phase.includes("CRIT")) return "Verifying evidence";
  if (phase.includes("SYNTH")) return "Synthesizing report";
  return "Processing";
}

function extractSafeQueries(steps: ThinkingStep[]): string[] {
  const queries: string[] = [];
  for (const st of steps) {
    const q =
      st.args?.query ||
      st.args?.q ||
      st.args?.searchQuery ||
      st.args?.topic ||
      st.args?.symbol;
    if (typeof q === "string" && q.trim()) {
      const clean = q.trim();
      if (!queries.includes(clean)) queries.push(clean);
    }
  }
  return queries;
}

function countSafeSources(steps: ThinkingStep[]): number {
  let count = 0;
  for (const st of steps) {
    if (st.phase === "TOOL_OBSERVATION" || st.tool) {
      if (typeof st.observation === "string") {
        const urls = st.observation.match(/https?:\/\/[^\s)]+/g);
        if (urls && urls.length > 0) {
          count += urls.length;
        } else if (st.status === "completed") {
          count += 1;
        }
      }
    }
  }
  return count;
}

export function ResearchVoiceWorkspace({
  pipelineState,
  pipelineUi,
  analyserNode,
  isDark,
  isStarted,
  effectiveListening,
  effectiveAiSpeaking,
  isAiLoading,
  effortLevel,
  interimText,
  messages,
  currentThinkingSteps,
  manualInput,
  copiedId,
  quickPrompts,
  chatScrollRef,
  onManualInputChange,
  onSubmitText,
  onToggleListening,
  onStopAiSpeaking,
  onCopy,
  onReplaySummary,
  onOpenGroundingDrawer,
  onOpenFactCheck,
  onExportTranscript,
  onClearHistory,
}: ResearchVoiceWorkspaceProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isAiLoading) {
      setElapsedMs(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 200);
    return () => window.clearInterval(id);
  }, [isAiLoading]);

  const safeQueries = useMemo(
    () => extractSafeQueries(currentThinkingSteps),
    [currentThinkingSteps]
  );
  const safeSourceCount = useMemo(
    () => countSafeSources(currentThinkingSteps),
    [currentThinkingSteps]
  );
  const latestStep =
    currentThinkingSteps.length > 0
      ? currentThinkingSteps[currentThinkingSteps.length - 1]
      : null;

  return (
    <section className="va-card flex w-full flex-col overflow-hidden">
      {/* Top Research Status & Acoustic Playback Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--va-border)] bg-[var(--va-surface-muted)]/40 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--va-border)] bg-[var(--va-surface)] px-1">
            <VisualizerCanvas
              state={pipelineState}
              analyserNode={analyserNode}
              isDark={isDark}
              width={88}
              height={38}
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${pipelineUi.chip}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${pipelineUi.color}`} />
                {pipelineUi.label}
              </span>
              <span className="text-[11px] font-medium text-[var(--va-ink-muted)]">
                Full report on screen · 2–3 sentence spoken summary
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-[var(--va-ink)]">
              {pipelineUi.headline}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isStarted}
            onClick={onToggleListening}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition cursor-pointer ${
              effectiveListening
                ? "border border-rose-500 bg-rose-600 text-white"
                : "va-btn-primary"
            }`}
          >
            {effectiveListening ? "Stop & search" : "Ask by voice"}
          </button>

          {effectiveAiSpeaking && (
            <button
              type="button"
              onClick={onStopAiSpeaking}
              className="rounded-full border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300 cursor-pointer"
            >
              Interrupt
            </button>
          )}

          {messages.length > 0 && (
            <>
              <button
                type="button"
                onClick={onExportTranscript}
                className="va-btn-secondary px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Export
              </button>
              <button
                type="button"
                onClick={onClearHistory}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--va-ink-muted)] hover:text-rose-500 transition cursor-pointer"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live User-Safe Research Progress Strip (never shows model reasoning) */}
      {isAiLoading && (
        <div className="border-b border-[var(--va-border)] bg-[var(--va-surface-muted)]/60 px-4 py-3.5 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[var(--va-ink)]">
                <span className="h-2 w-2 rounded-full bg-[var(--va-accent)] animate-pulse" />
                <span>{getSafePhaseLabel(latestStep?.phase)}</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--va-ink-muted)]">
                <span>{safeSourceCount} {safeSourceCount === 1 ? "source" : "sources"}</span>
                <span>{(elapsedMs / 1000).toFixed(1)}s</span>
              </div>
            </div>

            {safeQueries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[var(--va-ink-muted)]">Queries:</span>
                {safeQueries.map((q, idx) => (
                  <span
                    key={idx}
                    className="rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] px-2.5 py-0.5 text-[11px] text-[var(--va-ink)]"
                  >
                    {q}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Editorial Research Reports Stream */}
      <div
        ref={chatScrollRef}
        className="flex-1 overflow-y-auto px-4 py-6 sm:px-8"
        style={{ minHeight: "360px", maxHeight: "calc(100vh - 340px)" }}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          {messages.length === 0 && !isAiLoading && (
            <div className="py-8 text-center sm:py-12">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--va-accent)]">
                Research Mode · Cascade Evidence Pipeline
              </p>
              <h2 className="va-serif mt-2 text-2xl font-semibold text-[var(--va-ink)] sm:text-3xl">
                Ask for verified facts, data, or analysis
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-[var(--va-ink-muted)]">
                Chatly runs multi-step web and fact-check verification, displays the full cited report here, and speaks a concise 2–3 sentence summary.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {quickPrompts.slice(0, 4).map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onSubmitText(item.prompt)}
                    className="va-btn-secondary px-3.5 py-2 text-xs font-medium cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.sender === "user";
            const msgQueries = msg.thinkingSteps ? extractSafeQueries(msg.thinkingSteps) : [];
            const msgSources = msg.thinkingSteps ? countSafeSources(msg.thinkingSteps) : 0;

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-xs bg-[var(--va-ink)] px-4 py-3 text-sm text-[var(--va-canvas)]">
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  </div>
                </div>
              );
            }

            return (
              <article
                key={msg.id}
                className="rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)] p-5 sm:p-6"
              >
                {/* Report Header Meta */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--va-border)] pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="va-serif text-sm font-semibold text-[var(--va-ink)]">
                      Research Report
                    </span>
                    {msg.model && (
                      <span className="rounded-full border border-[var(--va-border)] bg-[var(--va-surface-muted)] px-2 py-0.5 font-mono text-[10px] text-[var(--va-ink-muted)]">
                        {msg.model}
                      </span>
                    )}
                    {msgSources > 0 && (
                      <span className="text-[11px] text-[var(--va-ink-muted)]">
                        {msgSources} sources checked
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {msg.ragSource && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenGroundingDrawer({
                            ragSource: msg.ragSource!,
                            groundingDetails: msg.groundingDetails,
                            messageText: msg.text,
                          })
                        }
                        className="rounded-full border border-[var(--va-accent)]/30 bg-[var(--va-accent)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--va-accent)] hover:bg-[var(--va-accent)]/15 cursor-pointer"
                      >
                        Inspect Sources
                      </button>
                    )}
                    {msg.factCheck && (
                      <button
                        type="button"
                        onClick={() => onOpenFactCheck(msg.factCheck!)}
                        className="rounded-full border border-[var(--va-border)] bg-[var(--va-surface-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--va-ink)] hover:border-[var(--va-accent)] cursor-pointer"
                      >
                        Truth {Math.round(msg.factCheck.credibilityScore ?? 70)}%
                      </button>
                    )}
                  </div>
                </div>

                {msgQueries.length > 0 && (
                  <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--va-ink-muted)]">
                    <span>Searched:</span>
                    {msgQueries.map((q, idx) => (
                      <span
                        key={idx}
                        className="rounded-md bg-[var(--va-surface-muted)] px-2 py-0.5 text-[var(--va-ink)]"
                      >
                        {q}
                      </span>
                    ))}
                  </div>
                )}

                {/* Full Report Body */}
                <div className="prose-sm max-w-none whitespace-pre-wrap break-words text-sm leading-7 text-[var(--va-ink)]">
                  {msg.text}
                </div>

                {/* Spoken Summary Notice + Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--va-border)] pt-3 text-xs text-[var(--va-ink-muted)]">
                  <span>
                    {msg.spokenSummary
                      ? "Spoken summary available (2–3 sentences)"
                      : "Text-only report (no spoken summary generated)"}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onCopy(msg.text, msg.id)}
                      className="font-medium hover:text-[var(--va-ink)] cursor-pointer"
                    >
                      {copiedId === msg.id ? "Copied" : "Copy report"}
                    </button>
                    {(msg.audio || msg.spokenSummary) && (
                      <button
                        type="button"
                        onClick={() => onReplaySummary(msg)}
                        className="font-semibold text-[var(--va-accent)] hover:underline cursor-pointer"
                      >
                        Replay summary
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          {interimText && (
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs italic text-rose-600 dark:text-rose-300">
                {interimText}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Research Question Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!manualInput.trim()) return;
          const q = manualInput.trim();
          onManualInputChange("");
          onSubmitText(q);
        }}
        className="flex items-center gap-2 border-t border-[var(--va-border)] bg-[var(--va-surface)] px-4 py-3 sm:px-6"
      >
        <button
          type="button"
          onClick={onToggleListening}
          aria-label={effectiveListening ? "Stop voice input" : "Start voice input"}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-sm transition cursor-pointer ${
            effectiveListening
              ? "border-rose-500 bg-rose-500/15 text-rose-500"
              : "border-[var(--va-border)] bg-[var(--va-surface-muted)] text-[var(--va-ink)] hover:border-[var(--va-accent)]"
          }`}
        >
          {effectiveListening ? "■" : "Mic"}
        </button>

        <input
          type="text"
          value={manualInput}
          onChange={(e) => onManualInputChange(e.target.value)}
          placeholder={`Ask a research question (${effortLevel.toLowerCase()} effort)…`}
          className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm text-[var(--va-ink)] placeholder:text-[var(--va-ink-muted)] outline-none"
        />

        <button
          type="submit"
          disabled={!manualInput.trim() || isAiLoading}
          className="va-btn-primary shrink-0 px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
        >
          Research
        </button>
      </form>
    </section>
  );
}
