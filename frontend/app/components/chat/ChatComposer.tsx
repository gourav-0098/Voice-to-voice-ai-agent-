"use client";

import React, { useRef, useEffect } from "react";
import Link from "next/link";
import { ArrowUp, Square, Mic } from "lucide-react";

interface ChatComposerProps {
  value: string;
  onChange: (val: string) => void;
  onSubmit: (e?: React.FormEvent) => void;
  onStop?: () => void;
  isLoading: boolean;
  operatingMode: "FAST" | "SEARCH";
  onModeChange: (mode: "FAST" | "SEARCH") => void;
}

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  isLoading,
  operatingMode,
  onModeChange,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  return (
    <div className="border-t border-[var(--va-border)] bg-[var(--va-surface)]/90 px-3 py-3 sm:px-6 sm:py-4 backdrop-blur-md">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(e);
        }}
        className="mx-auto max-w-3xl rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)] p-2.5 shadow-sm transition focus-within:border-[var(--va-accent)]"
      >
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSubmit(e);
            }
          }}
          placeholder={
            operatingMode === "SEARCH"
              ? "Ask a research question for cited evidence..."
              : "Message Chatly (Enter to send, Shift+Enter for new line)..."
          }
          rows={1}
          aria-label="Message input"
          className="max-h-40 w-full resize-none bg-transparent px-2 py-1.5 text-sm text-[var(--va-ink)] placeholder:text-[var(--va-muted)] outline-none"
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--va-border)] pt-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onModeChange("FAST")}
              className={`relative rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                operatingMode === "FAST"
                  ? "bg-[var(--va-elevated)] text-[var(--va-ink)] after:absolute after:bottom-0 after:left-2 after:right-2 after:h-[2px] after:bg-[var(--va-accent)] after:rounded-full"
                  : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
              }`}
            >
              Conversational
            </button>
            <button
              type="button"
              onClick={() => onModeChange("SEARCH")}
              className={`relative rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                operatingMode === "SEARCH"
                  ? "bg-[var(--va-elevated)] text-[var(--va-ink)] after:absolute after:bottom-0 after:left-2 after:right-2 after:h-[2px] after:bg-[var(--va-accent)] after:rounded-full"
                  : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
              }`}
            >
              Research
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Link
              href="/voice"
              title="Open Voice Studio"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--va-border)] bg-[var(--va-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--va-ink)] hover:opacity-80 transition"
            >
              <Mic className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Voice</span>
            </Link>

            {isLoading && onStop ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop generating"
                className="inline-flex items-center gap-1 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!value.trim() || isLoading}
                aria-label="Send message"
                className="va-btn-primary inline-flex items-center gap-1 px-3.5 py-1.5 text-xs disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>Send</span>
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </form>
      <p className="mt-1.5 text-center text-[11px] text-[var(--va-muted)]">
        Chatly can research, synthesize, and cite verified sources. Verify critical figures.
      </p>
    </div>
  );
}
