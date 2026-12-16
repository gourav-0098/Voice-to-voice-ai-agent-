"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

const THEME_OPTIONS = ["light", "dark", "system"] as const;

export function ThemeModeSelect({ className = "" }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div
        className={`h-9 w-28 rounded-xl border border-[var(--chatly-border)] bg-[var(--chatly-elevated)] animate-pulse ${className}`}
      />
    );
  }

  const active = THEME_OPTIONS.includes((theme as any) || "system") ? (theme as "light" | "dark" | "system") : "system";

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className={`inline-flex items-center rounded-xl border border-[var(--chatly-border)] bg-[var(--chatly-elevated)] p-0.5 text-[11px] font-semibold ${className}`}
    >
      {THEME_OPTIONS.map((opt) => {
        const isSelected = active === opt;
        return (
          <button
            key={opt}
            type="button"
            onClick={() => setTheme(opt)}
            aria-pressed={isSelected}
            className={`rounded-lg px-2 py-1 capitalize transition cursor-pointer ${
              isSelected
                ? "bg-[var(--chatly-accent)] text-[var(--chatly-on-accent)]"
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
