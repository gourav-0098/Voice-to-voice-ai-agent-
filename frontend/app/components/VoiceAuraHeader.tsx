"use client";

import Link from "next/link";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

export function VoiceAuraLogo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 shrink-0">
      <div className="flex items-center gap-[3px] text-[var(--va-ink)]" aria-hidden="true">
        <span className="w-[3px] h-2.5 rounded-full bg-current" />
        <span className="w-[3px] h-4 rounded-full bg-current" />
        <span className="w-[3px] h-2 rounded-full bg-current" />
        <span className="w-[3px] h-3.5 rounded-full bg-current" />
        <span className="w-[3px] h-2.5 rounded-full bg-current" />
      </div>
      <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-[var(--va-ink)]">
        VOICE AURA
      </span>
    </Link>
  );
}

const THEME_OPTIONS = ["light", "dark"] as const;

export function VoiceAuraHeader({
  activeRoute,
  rightSlot,
}: {
  activeRoute: "voice" | "chat" | "dashboard" | "admin";
  rightSlot?: React.ReactNode;
}) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const currentTheme: "light" | "dark" =
    mounted && (theme === "light" || theme === "dark")
      ? theme
      : mounted && resolvedTheme === "dark"
      ? "dark"
      : "light";

  const navItems: Array<{ key: "voice" | "chat" | "dashboard" | "admin"; label: string; href: string }> = [
    { key: "voice", label: "Voice", href: "/voice" },
    { key: "chat", label: "Chat", href: "/chat" },
    { key: "dashboard", label: "Dashboard", href: "/dashboard" },
    { key: "admin", label: "Admin", href: "/admin" },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--va-border)] bg-[var(--va-surface)]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
        <div className="flex items-center gap-4 min-w-0">
          <VoiceAuraLogo href="/" />
          <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const active = item.key === activeRoute;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className={`relative px-3 py-1.5 text-xs font-semibold rounded-xl transition ${
                    active
                      ? "text-[var(--va-ink)] bg-[var(--va-elevated)] after:absolute after:bottom-0 after:left-3 after:right-3 after:h-[2px] after:bg-[var(--va-accent)] after:rounded-full"
                      : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div
            role="group"
            aria-label="Theme preference"
            className="inline-flex items-center rounded-xl border border-[var(--va-border)] bg-[var(--va-elevated)] p-0.5 text-[10px] sm:text-[11px] font-semibold"
          >
            {THEME_OPTIONS.map((opt) => {
              const selected = currentTheme === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setTheme(opt)}
                  aria-pressed={selected}
                  className={`rounded-lg px-1.5 py-1 sm:px-2 capitalize transition cursor-pointer ${
                    selected
                      ? "bg-[var(--va-cta-bg)] text-[var(--va-cta-ink)]"
                      : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {rightSlot}
        </div>
      </div>

      {/* Mobile sub-nav (prevents overflow at 320px/360px) */}
      <nav aria-label="Mobile navigation" className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-[var(--va-border)] px-3 py-1.5">
        {navItems.map((item) => {
          const active = item.key === activeRoute;
          return (
            <Link
              key={item.key}
              href={item.href}
              className={`relative shrink-0 px-2.5 py-1 text-[11px] font-semibold rounded-lg transition ${
                active
                  ? "text-[var(--va-ink)] bg-[var(--va-elevated)] after:absolute after:bottom-0 after:left-2 after:right-2 after:h-[2px] after:bg-[var(--va-accent)] after:rounded-full"
                  : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
