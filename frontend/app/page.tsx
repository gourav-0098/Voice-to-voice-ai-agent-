"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { ArrowRight, Mic, BookOpen, MessageSquare, Volume2, Square, Menu, X } from "lucide-react";
import { VoiceAuraLogo } from "./components/VoiceAuraHeader";
import "./styles/voice-aura.css";

interface StoredUser {
  name: string;
  email: string;
  avatar?: string;
  role?: string;
}

const THEME_OPTIONS = ["light", "dark"] as const;

const SILK_PATHS = [
  "M 0 92 C 80 78, 150 56, 230 68 C 310 80, 360 104, 440 88",
  "M 0 96 C 85 74, 155 48, 232 62 C 309 76, 362 108, 440 86",
  "M 0 100 C 90 70, 160 40, 234 56 C 308 72, 364 112, 440 84",
  "M 0 104 C 92 68, 162 34, 235 52 C 308 70, 366 116, 440 82",
  "M 0 108 C 94 64, 165 28, 236 48 C 307 68, 368 120, 440 80",
  "M 0 112 C 95 62, 168 24, 238 46 C 308 68, 370 124, 440 78",
  "M 0 116 C 96 66, 170 30, 239 50 C 308 70, 370 122, 440 82",
  "M 0 120 C 96 72, 170 38, 240 58 C 310 78, 370 118, 440 86",
  "M 0 124 C 94 80, 168 48, 240 66 C 312 84, 368 114, 440 90",
  "M 0 128 C 92 88, 166 58, 240 76 C 314 94, 366 112, 440 94",
  "M 0 132 C 88 96, 164 68, 240 84 C 316 100, 364 110, 440 98",
];

const EXPERIENCES = [
  {
    index: "01",
    label: "Persona",
    title: "Live duplex voice",
    description:
      "Speak naturally with instant barge-in interruption and responsive Hindi, Hinglish, and English conversation designed around distinct character framing.",
    href: "/voice",
    cta: "Open Voice Studio",
    Icon: Mic,
  },
  {
    index: "02",
    label: "Research",
    title: "Cited spoken answers",
    description:
      "Full source-linked reports stay readable on screen while a concise two- to three-sentence spoken summary delivers the takeaway aloud.",
    href: "/voice?mode=research",
    cta: "Try Research voice",
    Icon: BookOpen,
  },
  {
    index: "03",
    label: "Chat",
    title: "Focused text workspace",
    description:
      "Draft, compare, and investigate in a calm reading layout with quick switching between fast conversational replies and web-grounded research.",
    href: "/chat",
    cta: "Start a chat",
    Icon: MessageSquare,
  },
];

export default function Home() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [currentUser, setCurrentUser] = useState<StoredUser | null>(null);
  const [activeSamplePlaying, setActiveSamplePlaying] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      const stored = window.localStorage.getItem("chatly_user");
      if (stored) {
        setCurrentUser(JSON.parse(stored));
      }
    } catch {
      // Ignore malformed local user cache
    }
  }, []);

  const isDark = mounted ? resolvedTheme === "dark" : false;
  const currentTheme: "light" | "dark" =
    mounted && (theme === "light" || theme === "dark")
      ? theme
      : isDark
      ? "dark"
      : "light";

  const handleLogout = () => {
    try {
      window.localStorage.removeItem("chatly_token");
      window.localStorage.removeItem("chatly_user");
    } catch {
      // Ignore storage failures
    }
    setCurrentUser(null);
    setMobileMenuOpen(false);
  };

  const handlePlaySample = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (activeSamplePlaying) {
      window.speechSynthesis.cancel();
      setActiveSamplePlaying(false);
      return;
    }

    window.speechSynthesis.cancel();
    const text =
      "Namaste! Main Chatly hoon. Chahe quick conversation ho ya verified sources ke saath deep research, aap bolkar ya likhkar dono tarah se shuru kar sakte hain.";
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "hi-IN";
    utterance.rate = 1.02;
    utterance.onstart = () => setActiveSamplePlaying(true);
    utterance.onend = () => setActiveSamplePlaying(false);
    utterance.onerror = () => setActiveSamplePlaying(false);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <div
      data-theme={isDark ? "dark" : "light"}
      className="va-shell min-h-screen w-full overflow-x-hidden bg-[var(--va-canvas)] text-[var(--va-ink)] transition-colors duration-200"
    >
      {/* Navigation */}
      <header className="sticky top-0 z-30 border-b border-[var(--va-border)] bg-[var(--va-surface)]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-8 min-w-0">
            <VoiceAuraLogo href="/" />
            <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--va-muted)]">
              <Link href="/voice" className="transition hover:text-[var(--va-ink)]">
                Voice Studio
              </Link>
              <Link href="/chat" className="transition hover:text-[var(--va-ink)]">
                Chat
              </Link>
              <Link href="/dashboard" className="transition hover:text-[var(--va-ink)]">
                Dashboard
              </Link>
              {currentUser?.role === "admin" && (
                <Link href="/admin" className="transition hover:text-[var(--va-ink)]">
                  Admin
                </Link>
              )}
            </nav>
          </div>

          <div className="hidden md:flex items-center gap-3 shrink-0">
            <div
              role="group"
              aria-label="Theme preference"
              className="inline-flex items-center rounded-xl border border-[var(--va-border)] bg-[var(--va-elevated)] p-0.5 text-xs font-medium"
            >
              {THEME_OPTIONS.map((opt) => {
                const selected = currentTheme === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setTheme(opt)}
                    aria-pressed={selected}
                    className={`rounded-lg px-2.5 py-1 capitalize transition cursor-pointer ${
                      selected
                        ? "bg-[var(--va-surface)] text-[var(--va-ink)]"
                        : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {currentUser ? (
              <div className="flex items-center gap-3">
                <Link
                  href="/dashboard"
                  className="max-w-[140px] truncate text-sm font-medium text-[var(--va-ink)] hover:opacity-75 transition"
                >
                  {currentUser.name}
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-xl border border-[var(--va-border)] px-3 py-1.5 text-xs font-medium text-[var(--va-muted)] transition hover:border-[var(--va-ink)] hover:text-[var(--va-ink)] cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className="rounded-xl px-3.5 py-2 text-sm font-medium text-[var(--va-muted)] transition hover:text-[var(--va-ink)]"
                >
                  Log in
                </Link>
                <Link
                  href="/signup"
                  className="va-btn-primary inline-flex items-center px-4 py-2 text-sm"
                >
                  Sign up
                </Link>
              </div>
            )}
          </div>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            className="inline-flex md:hidden items-center justify-center rounded-xl border border-[var(--va-border)] bg-[var(--va-surface)] p-2 text-[var(--va-ink)] cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-[var(--va-border)] bg-[var(--va-surface)] px-4 py-4 md:hidden">
            <nav aria-label="Mobile navigation" className="flex flex-col gap-1 text-sm font-medium">
              <Link
                href="/voice"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-[var(--va-ink)] hover:bg-[var(--va-elevated)]"
              >
                Voice Studio
              </Link>
              <Link
                href="/chat"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-[var(--va-ink)] hover:bg-[var(--va-elevated)]"
              >
                Chat
              </Link>
              <Link
                href="/dashboard"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-[var(--va-ink)] hover:bg-[var(--va-elevated)]"
              >
                Dashboard
              </Link>
              {currentUser?.role === "admin" && (
                <Link
                  href="/admin"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-xl px-3 py-2.5 text-[var(--va-ink)] hover:bg-[var(--va-elevated)]"
                >
                  Admin
                </Link>
              )}
            </nav>

            <div className="mt-4 flex flex-col gap-3 border-t border-[var(--va-border)] pt-4">
              <div
                role="group"
                aria-label="Theme preference"
                className="grid grid-cols-2 rounded-xl border border-[var(--va-border)] bg-[var(--va-elevated)] p-0.5 text-xs font-medium"
              >
                {THEME_OPTIONS.map((opt) => {
                  const selected = currentTheme === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setTheme(opt)}
                      aria-pressed={selected}
                      className={`rounded-lg py-1.5 capitalize transition cursor-pointer ${
                        selected
                          ? "bg-[var(--va-surface)] text-[var(--va-ink)]"
                          : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>

              {currentUser ? (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="truncate text-sm font-medium text-[var(--va-ink)]">
                    {currentUser.name}
                  </span>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="rounded-xl border border-[var(--va-border)] px-3 py-1.5 text-xs font-medium text-[var(--va-muted)] cursor-pointer"
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="inline-flex items-center justify-center rounded-xl border border-[var(--va-border)] bg-[var(--va-surface)] px-4 py-2.5 text-sm font-medium text-[var(--va-ink)]"
                  >
                    Log in
                  </Link>
                  <Link
                    href="/signup"
                    onClick={() => setMobileMenuOpen(false)}
                    className="va-btn-primary inline-flex items-center justify-center px-4 py-2.5 text-sm"
                  >
                    Sign up
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <main>
        {/* Editorial Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-20 lg:px-8">
          <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-7">
              <div className="mb-6 flex items-center gap-3">
                <span className="h-[2px] w-7 rounded-full bg-[var(--va-accent)]" aria-hidden="true" />
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--va-muted)]">
                  Chatly · Voice &amp; Research AI
                </span>
              </div>

              <h1 className="va-serif text-4xl font-semibold leading-[1.08] tracking-[-0.02em] text-[var(--va-ink)] sm:text-5xl lg:text-[3.75rem]">
                Speak naturally.
                <br />
                Read the evidence.
              </h1>

              <p className="mt-6 max-w-xl text-base leading-relaxed text-[var(--va-muted)] sm:text-lg">
                A real-time multimodal assistant built for two distinct voice workflows:
                live <span className="font-medium text-[var(--va-ink)]">Persona</span> duplex
                conversation and cited <span className="font-medium text-[var(--va-ink)]">Research</span>{" "}
                with concise spoken summaries—alongside a clean text chat workspace.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <Link
                  href="/voice"
                  className="va-btn-primary inline-flex items-center justify-center gap-2 px-6 py-3 text-sm"
                >
                  <span>Open Voice Studio</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>

                <Link
                  href="/chat"
                  className="inline-flex items-center justify-center gap-2 rounded-[14px] border border-[var(--va-border)] bg-[var(--va-surface)] px-5 py-3 text-sm font-medium text-[var(--va-ink)] transition hover:border-[var(--va-ink)]/40 hover:bg-[var(--va-elevated)]"
                >
                  <span>Start Chat</span>
                </Link>

                <button
                  type="button"
                  onClick={handlePlaySample}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-[var(--va-muted)] transition hover:text-[var(--va-ink)] cursor-pointer"
                >
                  {activeSamplePlaying ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>Stop sample</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-4 w-4" />
                      <span>Hear a sample</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Minimal Acoustic Sculpture Preview Card */}
            <div className="lg:col-span-5">
              <div className="relative overflow-hidden rounded-[28px] border border-[var(--va-border)] bg-[var(--va-surface)] p-6 sm:p-7">
                <div aria-hidden="true" className="va-backdrop-dots pointer-events-none absolute inset-0 opacity-45" />

                <div className="relative z-10">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--va-muted)]">
                    <span className="uppercase tracking-[0.12em]">Acoustic Studio</span>
                    <span className="va-mono">EN · HI</span>
                  </div>

                  {/* Parametric contour artwork echoing /voice */}
                  <div className="my-7 overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-canvas)] py-4">
                    <svg
                      viewBox="0 0 440 160"
                      preserveAspectRatio="xMidYMid slice"
                      className="h-36 w-full sm:h-40"
                      fill="none"
                      aria-hidden="true"
                    >
                      {SILK_PATHS.map((d, idx) => {
                        const isFocal = idx === 5;
                        const distance = Math.abs(idx - 5);
                        return (
                          <path
                            key={idx}
                            d={d}
                            stroke={isFocal ? "var(--va-accent)" : "var(--va-ink)"}
                            strokeWidth={isFocal ? 1.6 : 0.9}
                            strokeOpacity={isFocal ? 0.95 : Math.max(0.12, 0.42 - distance * 0.05)}
                          />
                        );
                      })}
                    </svg>
                  </div>

                  <div className="divide-y divide-[var(--va-border)] border-t border-[var(--va-border)] text-sm">
                    <div className="flex items-center justify-between py-3">
                      <div>
                        <p className="font-semibold text-[var(--va-ink)]">Persona</p>
                        <p className="text-xs text-[var(--va-muted)]">Low-latency duplex voice</p>
                      </div>
                      <span className="h-2 w-2 rounded-full bg-[var(--va-accent)]" aria-hidden="true" />
                    </div>
                    <div className="flex items-center justify-between pt-3">
                      <div>
                        <p className="font-semibold text-[var(--va-ink)]">Research</p>
                        <p className="text-xs text-[var(--va-muted)]">Cited reports, spoken summaries</p>
                      </div>
                      <span className="va-mono text-[11px] text-[var(--va-muted)]">2–3 sent.</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Ways to Work — Editorial Ruled Grid */}
        <section className="border-t border-[var(--va-border)] bg-[var(--va-surface)]">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="max-w-xl">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--va-accent)]">
                Workspace
              </p>
              <h2 className="va-serif mt-2 text-3xl font-semibold tracking-tight text-[var(--va-ink)] sm:text-4xl">
                Three modes built for clarity
              </h2>
            </div>

            <div className="mt-10 grid divide-y divide-[var(--va-border)] border-t border-[var(--va-border)] md:grid-cols-3 md:divide-x md:divide-y-0">
              {EXPERIENCES.map(({ index, label, title, description, href, cta, Icon }) => (
                <article
                  key={index}
                  className="flex flex-col justify-between py-8 md:px-7 md:first:pl-0 md:last:pr-0"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="va-mono text-xs text-[var(--va-muted)]">
                        {index} · {label}
                      </span>
                      <Icon className="h-4 w-4 text-[var(--va-muted)]" aria-hidden="true" />
                    </div>

                    <h3 className="va-serif mt-5 text-2xl font-semibold tracking-tight text-[var(--va-ink)]">
                      {title}
                    </h3>

                    <p className="mt-3 text-sm leading-relaxed text-[var(--va-muted)]">
                      {description}
                    </p>
                  </div>

                  <Link
                    href={href}
                    className="mt-7 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--va-ink)] transition hover:text-[var(--va-accent)]"
                  >
                    <span>{cta}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Bottom CTA Strip */}
        <section className="border-t border-[var(--va-border)] bg-[var(--va-canvas)]">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center lg:px-8">
            <div className="max-w-lg">
              <h2 className="va-serif text-2xl font-semibold tracking-tight text-[var(--va-ink)] sm:text-3xl">
                Ready when you are.
              </h2>
              <p className="mt-1.5 text-sm text-[var(--va-muted)]">
                Launch Voice Studio directly, or create an account to save conversation history and manage quota across sessions.
              </p>
            </div>

            <div className="flex w-full shrink-0 flex-col gap-2.5 sm:w-auto sm:flex-row">
              <Link
                href={currentUser ? "/dashboard" : "/signup"}
                className="va-btn-primary inline-flex items-center justify-center whitespace-nowrap px-5 py-2.5 text-sm"
              >
                {currentUser ? "Open Dashboard" : "Create account"}
              </Link>
              <Link
                href="/voice"
                className="inline-flex items-center justify-center whitespace-nowrap rounded-[14px] border border-[var(--va-border)] bg-[var(--va-surface)] px-5 py-2.5 text-sm font-medium text-[var(--va-ink)] transition hover:border-[var(--va-ink)]/40 hover:bg-[var(--va-elevated)]"
              >
                Enter Voice Studio
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--va-border)] bg-[var(--va-surface)]">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 text-xs text-[var(--va-muted)] sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <VoiceAuraLogo href="/" />
            <span>·</span>
            <span>Chatly</span>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-5">
            <Link href="/voice" className="hover:text-[var(--va-ink)] transition">Voice Studio</Link>
            <Link href="/chat" className="hover:text-[var(--va-ink)] transition">Chat</Link>
            <Link href="/dashboard" className="hover:text-[var(--va-ink)] transition">Dashboard</Link>
            <Link href="/login" className="hover:text-[var(--va-ink)] transition">Log in</Link>
            <Link href="/signup" className="hover:text-[var(--va-ink)] transition">Sign up</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
