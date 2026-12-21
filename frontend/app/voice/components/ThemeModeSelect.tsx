"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

const THEME_OPTIONS = ["light", "dark"] as const;

export function ThemeModeSelect({ className = "" }: { className?: string }) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div
        className={`h-8 w-20 sm:h-9 sm:w-24 rounded-xl border border-[var(--chatly-border)] bg-[var(--chatly-elevated)] animate-pulse ${className}`}
      />
    );
  }

  const active: "light" | "dark" =
    theme === "light" || theme === "dark"
      ? theme
      : resolvedTheme === "dark"
      ? "dark"
      : "light";

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className={`inline-flex items-center rounded-xl border border-[var(--chatly-border)] bg-[var(--chatly-surface)] p-0.5 text-[10px] sm:text-[11px] font-semibold shadow-xs ${className}`}
    >
      {THEME_OPTIONS.map((opt) => {
        const isSelected = active === opt;
        return (
          <button
            key={opt}
            type="button"
            onClick={() => setTheme(opt)}
            aria-pressed={isSelected}
            className={`rounded-lg px-1.5 py-1 sm:px-2 capitalize transition cursor-pointer ${
              isSelected
                ? "bg-[var(--chatly-cta-bg)] text-[var(--chatly-cta-ink)]"
                : "text-[var(--chatly-muted)] hover:text-[var(--chatly-ink)]"
            }`}
          >
            {opt}
          </button>
        );
      })}
    </div>
  );
}
