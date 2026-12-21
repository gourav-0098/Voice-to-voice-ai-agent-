"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  User,
  Mic,
  SlidersHorizontal,
  Palette,
  Database,
  Info,
  ChevronRight,
  ChevronLeft,
  X,
  Check,
  Volume2,
  VolumeX,
  Shield,
  LayoutDashboard,
  Trash2,
  Swords,
} from "lucide-react";
import { ThemeToggle } from "../../components/ThemeToggle";
import { VoiceOption } from "../page";

// ─────────────────────────────────────────────────────────────
//  TYPES
// ─────────────────────────────────────────────────────────────
export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role?: string;
  avatar?: string;
  dob?: string;
  bio?: string;
  gender?: string;
  phone?: string;
  location?: string;
  jobTitle?: string;
  preferredLanguage?: string;
  voicePersonaPreference?: string;
  quota?: {
    isAdmin: boolean;
    remainingHourly: number | string;
    remainingDaily: number | string;
    totalHourly: number | string;
    totalDaily: number | string;
  };
}

export interface SettingsPanelProps {
  currentUser: UserProfile | null;
  quota: UserProfile["quota"] | null;
  isAdmin: boolean;
  onSignIn: () => void;
  onSignOut: () => void;

  conversationMode: "voice-only" | "voice-chat" | "text-only";
  onModeChange: (mode: "voice-only" | "voice-chat" | "text-only") => void;

  selectedPersona: string;
  onPersonaChange: (id: string) => void;

  selectedLanguage: "all" | "hi" | "en";
  onLanguageChange: (lang: "all" | "hi" | "en") => void;
  selectedVoice: string;
  onVoiceChange: (id: string) => void;
  filteredVoices: VoiceOption[];

  voiceMuted: boolean;
  volume: number;
  onToggleMute: () => void;
  onVolumeChange: (v: number) => void;
  handsFree: boolean;
  onHandsFreeChange: (v: boolean) => void;

  isDark: boolean;

  activeModel: string;

  hasMessages: boolean;
  onClearHistory: () => void;
  onOpenDebateArena: () => void;
  lastTtfa: number | null;

  isMobile?: boolean;
  onClose?: () => void;
}

// ─────────────────────────────────────────────────────────────
//  DATA
// ─────────────────────────────────────────────────────────────
const PERSONA_OPTIONS = [
  { id: "conversational", label: "Conversational", desc: "Warm and natural" },
  { id: "concise", label: "Ultra Concise", desc: "Single-sentence direct replies" },
  { id: "technical", label: "Tech Specialist", desc: "Architectural and precise" },
  { id: "tutor", label: "Patient Tutor", desc: "Analogies and clear steps" },
  { id: "rational", label: "Rationalist", desc: "Evidence-led and objective" },
  { id: "andhbhakt", label: "Saffron Debater", desc: "One-sided debate character" },
];

type CategoryId = "account" | "voice_audio" | "ai_chat" | "appearance" | "memory" | "about";

interface Category {
  id: CategoryId;
  label: string;
  description: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const CATEGORIES: Category[] = [
  { id: "account", label: "Account", description: "Profile, plan and usage quota", Icon: User },
  { id: "voice_audio", label: "Voice & Audio", description: "Language, voice model and output", Icon: Mic },
  { id: "ai_chat", label: "AI & Chat", description: "Conversation layout and persona", Icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance", description: "Light and dark theme preferences", Icon: Palette },
  { id: "memory", label: "Memory", description: "Context storage and privacy", Icon: Database },
  { id: "about", label: "About & Tools", description: "Active capabilities and diagnostics", Icon: Info },
];

// ─────────────────────────────────────────────────────────────
//  VOICE AURA MICRO COMPONENTS
// ─────────────────────────────────────────────────────────────
function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      onClick={() => onChange(!value)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--va-accent)] ${
        value
          ? "border-[var(--va-accent)] bg-[var(--va-accent)]"
          : "border-[var(--va-border)] bg-[var(--va-elevated)]"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
          value ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--va-muted)]">
      {children}
    </p>
  );
}

function SettingRow({
  label,
  description,
  right,
}: {
  label: string;
  description?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[var(--va-border)] px-4 py-3.5 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--va-ink)] leading-snug">{label}</p>
        {description && (
          <p className="mt-0.5 text-xs text-[var(--va-muted)] leading-snug">{description}</p>
        )}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

function HairlineBadge({ children, accent = false }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
        accent
          ? "border-[var(--va-accent)]/35 bg-[var(--va-accent)]/10 text-[var(--va-accent)]"
          : "border-[var(--va-border)] bg-[var(--va-elevated)] text-[var(--va-muted)]"
      }`}
    >
      {children}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────
//  PANES
// ─────────────────────────────────────────────────────────────
function AccountPane({ p }: { p: SettingsPanelProps }) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--va-border)] bg-[var(--va-canvas)] p-4">
        <div className="flex items-center gap-3.5 mb-4">
          {p.currentUser?.avatar ? (
            <img
              src={p.currentUser.avatar}
              alt={p.currentUser.name}
              className="h-11 w-11 shrink-0 rounded-full border border-[var(--va-border)] object-cover"
            />
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] text-xs font-semibold text-[var(--va-ink)]">
              {p.currentUser ? p.currentUser.name.slice(0, 2).toUpperCase() : "G"}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--va-ink)]">
              {p.currentUser ? p.currentUser.name : "Guest User"}
            </p>
            <p className="truncate text-xs text-[var(--va-muted)]">
              {p.currentUser ? p.currentUser.email : "Not signed in"}
            </p>
          </div>
        </div>

        {p.currentUser ? (
          <div className="flex flex-col gap-2">
            <Link
              href="/dashboard"
              onClick={p.onClose}
              className="va-btn-primary w-full py-2.5 text-center text-xs font-medium"
            >
              Manage profile &amp; info
            </Link>
            <button
              type="button"
              onClick={p.onSignOut}
              className="w-full cursor-pointer rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] py-2.5 text-xs font-medium text-rose-600 transition hover:bg-rose-500/5 dark:text-rose-400"
            >
              Sign out
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Link
              href="/login"
              className="va-btn-primary flex-1 py-2.5 text-center text-xs font-medium"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="va-btn-secondary flex-1 py-2.5 text-center text-xs font-medium"
            >
              Create account
            </Link>
          </div>
        )}
      </div>

      <div>
        <SectionLabel>Usage Quota</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          {p.isAdmin ? (
            <SettingRow
              label="Account Plan"
              description="Administrator full access"
              right={<HairlineBadge accent>Admin · Unlimited</HairlineBadge>}
            />
          ) : (
            <>
              <SettingRow
                label="Hourly Quota"
                description="Rolling 60-minute window"
                right={
                  <span className="font-mono text-sm font-semibold text-[var(--va-ink)]">
                    {p.quota ? p.quota.remainingHourly : p.currentUser ? "30" : "10"} / {p.currentUser ? "30" : "10"}
                  </span>
                }
              />
              <SettingRow
                label="Daily Quota"
                description={p.currentUser ? "Unlimited for signed-in accounts" : "Resets daily"}
                right={
                  <span className="font-mono text-sm font-semibold text-[var(--va-accent)]">
                    {p.currentUser ? "Unlimited" : `${p.quota ? p.quota.remainingDaily : "50"} / 50`}
                  </span>
                }
              />
            </>
          )}
        </div>
      </div>

      <div>
        <SectionLabel>Navigation</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <Link
            href="/dashboard"
            onClick={p.onClose}
            className="flex items-center justify-between border-b border-[var(--va-border)] px-4 py-3.5 text-sm font-medium text-[var(--va-ink)] transition hover:bg-[var(--va-elevated)] last:border-b-0"
          >
            <span className="flex items-center gap-2.5">
              <LayoutDashboard className="h-4 w-4 text-[var(--va-muted)]" />
              Dashboard
            </span>
            <ChevronRight className="h-4 w-4 text-[var(--va-muted)]" />
          </Link>
          {p.isAdmin && (
            <Link
              href="/admin"
              onClick={p.onClose}
              className="flex items-center justify-between px-4 py-3.5 text-sm font-medium text-[var(--va-ink)] transition hover:bg-[var(--va-elevated)]"
            >
              <span className="flex items-center gap-2.5">
                <Shield className="h-4 w-4 text-[var(--va-muted)]" />
                Admin Console
              </span>
              <ChevronRight className="h-4 w-4 text-[var(--va-muted)]" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function VoiceAudioPane({ p }: { p: SettingsPanelProps }) {
  return (
    <div className="space-y-6">
      <div>
        <SectionLabel>Language Filter</SectionLabel>
        <div className="grid grid-cols-3 gap-1 rounded-full border border-[var(--va-border)] bg-[var(--va-canvas)] p-1">
          {(["all", "hi", "en"] as const).map((lang) => {
            const label = lang === "all" ? "All" : lang === "hi" ? "Hindi" : "English";
            const active = p.selectedLanguage === lang;
            return (
              <button
                key={lang}
                type="button"
                onClick={() => p.onLanguageChange(lang)}
                className={`cursor-pointer rounded-full py-2 text-xs font-medium transition ${
                  active
                    ? "bg-[var(--va-ink)] text-[var(--va-canvas)]"
                    : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <SectionLabel>Voice Model</SectionLabel>
          <span className="-mt-1.5 text-[11px] font-medium text-[var(--va-muted)]">
            {p.filteredVoices.length} available
          </span>
        </div>
        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
          {p.filteredVoices.map((v) => {
            const isSel = p.selectedVoice === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => p.onVoiceChange(v.id)}
                className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                  isSel
                    ? "border-[var(--va-accent)] bg-[var(--va-accent)]/[0.06]"
                    : "border-[var(--va-border)] bg-[var(--va-surface)] hover:bg-[var(--va-elevated)]"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className={`truncate text-xs font-semibold ${isSel ? "text-[var(--va-accent)]" : "text-[var(--va-ink)]"}`}>
                      {v.label}
                    </p>
                    <span className="shrink-0 rounded-full border border-[var(--va-border)] px-2 py-px text-[10px] font-medium text-[var(--va-muted)]">
                      {v.badge}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--va-muted)]">{v.desc}</p>
                </div>
                {isSel && <Check className="h-4 w-4 shrink-0 text-[var(--va-accent)]" />}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <SectionLabel>Audio Output</SectionLabel>
        <div className="space-y-4 rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)] p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {p.voiceMuted || p.volume === 0 ? (
                <VolumeX className="h-4 w-4 text-[var(--va-muted)]" />
              ) : (
                <Volume2 className="h-4 w-4 text-[var(--va-ink)]" />
              )}
              <div>
                <p className="text-sm font-medium text-[var(--va-ink)]">Output Volume</p>
                <p className="font-mono text-[11px] text-[var(--va-muted)]">
                  {p.voiceMuted ? "Muted" : `${Math.round(p.volume * 100)}%`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={p.onToggleMute}
              className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                p.voiceMuted
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                  : "border-[var(--va-border)] bg-[var(--va-elevated)] text-[var(--va-ink)] hover:opacity-80"
              }`}
            >
              {p.voiceMuted ? "Unmute" : "Mute"}
            </button>
          </div>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={p.voiceMuted ? 0 : p.volume}
            onChange={(e) => p.onVolumeChange(parseFloat(e.target.value))}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--va-border)] accent-[var(--va-accent)]"
            aria-label="Audio output volume"
          />
        </div>
      </div>

      <div>
        <SectionLabel>Microphone</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <SettingRow
            label="Hands-Free Mode"
            description="Automatically re-open the mic after each reply"
            right={
              <Toggle
                value={p.handsFree}
                onChange={p.onHandsFreeChange}
                label="Toggle hands-free mode"
              />
            }
          />
        </div>
      </div>
    </div>
  );
}

function AiChatPane({ p }: { p: SettingsPanelProps }) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--va-border)] bg-[var(--va-canvas)] px-4 py-3.5">
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--va-muted)]">
          Active Engine
        </p>
        <p className="mt-1 text-sm font-semibold text-[var(--va-ink)]">{p.activeModel}</p>
      </div>

      <div>
        <SectionLabel>Conversation Layout</SectionLabel>
        <div className="grid grid-cols-3 gap-1 rounded-full border border-[var(--va-border)] bg-[var(--va-canvas)] p-1">
          {([
            { id: "voice-only" as const, label: "Voice" },
            { id: "voice-chat" as const, label: "Split" },
            { id: "text-only" as const, label: "Text" },
          ]).map((m) => {
            const active = p.conversationMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => p.onModeChange(m.id)}
                className={`cursor-pointer rounded-full py-2 text-xs font-medium transition ${
                  active
                    ? "bg-[var(--va-ink)] text-[var(--va-canvas)]"
                    : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <SectionLabel>Persona</SectionLabel>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PERSONA_OPTIONS.map((opt) => {
            const isSel = p.selectedPersona === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => p.onPersonaChange(opt.id)}
                className={`cursor-pointer rounded-xl border p-3.5 text-left transition ${
                  isSel
                    ? "border-[var(--va-accent)] bg-[var(--va-accent)]/[0.06]"
                    : "border-[var(--va-border)] bg-[var(--va-surface)] hover:bg-[var(--va-elevated)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-semibold ${isSel ? "text-[var(--va-accent)]" : "text-[var(--va-ink)]"}`}>
                    {opt.label}
                  </span>
                  {isSel && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--va-accent)]" />}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[var(--va-muted)]">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function AppearancePane({ p }: { p: SettingsPanelProps }) {
  return (
    <div className="space-y-6">
      <div>
        <SectionLabel>Color Theme</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <SettingRow
            label={p.isDark ? "Dark theme" : "Light theme"}
            description="Switch between Voice Aura Light and Dark surfaces"
            right={<ThemeToggle />}
          />
        </div>
      </div>

      <div>
        <SectionLabel>Preview</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-canvas)] p-4">
          <div className="rounded-xl border border-[var(--va-border)] bg-[var(--va-surface)] p-3.5">
            <p className="va-serif text-sm font-semibold text-[var(--va-ink)]">Voice Aura</p>
            <p className="mt-1 text-xs text-[var(--va-muted)]">
              Clean neutral surfaces, serif headings, and cobalt active states.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <span className="inline-flex h-6 items-center rounded-full bg-[var(--va-ink)] px-3 text-[10px] font-medium text-[var(--va-canvas)]">
                Primary
              </span>
              <span className="inline-flex h-6 items-center rounded-full border border-[var(--va-accent)]/40 bg-[var(--va-accent)]/10 px-3 text-[10px] font-medium text-[var(--va-accent)]">
                Active
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MemoryPane({ p }: { p: SettingsPanelProps }) {
  return (
    <div className="space-y-6">
      <div>
        <SectionLabel>Memory Engine</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <SettingRow
            label="Semantic Memory"
            description="Vector search via Qdrant Cloud"
            right={<HairlineBadge accent>Active</HairlineBadge>}
          />
          <SettingRow
            label="Fact Distillation"
            description="Background extraction of durable facts"
            right={<HairlineBadge>Enabled</HairlineBadge>}
          />
          <SettingRow
            label="Privacy Guard"
            description="Credentials and sensitive data are never stored"
            right={<HairlineBadge>On</HairlineBadge>}
          />
        </div>
      </div>

      <div>
        <SectionLabel>Context</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <SettingRow
            label="Conversation History"
            description="Per-session context via MongoDB"
            right={<HairlineBadge>Session</HairlineBadge>}
          />
          <SettingRow
            label="Grounding Graph"
            description="Structured fact-check and debate references"
            right={<HairlineBadge>Qdrant</HairlineBadge>}
          />
        </div>
      </div>

      {p.hasMessages && (
        <div>
          <SectionLabel>Session Data</SectionLabel>
          <button
            type="button"
            onClick={p.onClearHistory}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-rose-500/35 bg-rose-500/5 py-2.5 px-4 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear conversation history
          </button>
        </div>
      )}
    </div>
  );
}

function AboutPane({ p }: { p: SettingsPanelProps }) {
  return (
    <div className="space-y-6">
      <div>
        <SectionLabel>Capabilities</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <SettingRow label="Live Web Search" description="Real-time evidence retrieval" right={<HairlineBadge>Enabled</HairlineBadge>} />
          <SettingRow label="Web Page Extraction" description="Structured source reading" right={<HairlineBadge>Enabled</HairlineBadge>} />
          <SettingRow label="Calculator & Tools" description="Math, time, and weather lookups" right={<HairlineBadge>Enabled</HairlineBadge>} />
          <SettingRow label="Streaming Pipeline" description="Low-latency duplex voice transport" right={<HairlineBadge accent>Active</HairlineBadge>} />
        </div>
      </div>

      <div>
        <SectionLabel>Session Diagnostics</SectionLabel>
        <div className="overflow-hidden rounded-2xl border border-[var(--va-border)] bg-[var(--va-surface)]">
          <SettingRow label="Model" right={<span className="font-mono text-xs font-medium text-[var(--va-ink)]">{p.activeModel}</span>} />
          <SettingRow
            label="Voice"
            right={
              <span className="max-w-[140px] truncate font-mono text-xs font-medium text-[var(--va-ink)]">
                {p.selectedVoice.replace("aura-", "").replace("-en", "").replace("sarvam-", "Sarvam ")}
              </span>
            }
          />
          {p.lastTtfa != null && (
            <SettingRow
              label="Last TTFA"
              description="Time to first audio chunk"
              right={<span className="font-mono text-xs font-semibold text-[var(--va-accent)]">{p.lastTtfa}ms</span>}
            />
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          p.onOpenDebateArena();
          if (p.isMobile && p.onClose) p.onClose();
        }}
        className="va-btn-primary flex w-full cursor-pointer items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium"
      >
        <Swords className="h-3.5 w-3.5" />
        Open AI Debate Arena
      </button>

      <div className="pt-1 text-center">
        <p className="text-[11px] font-medium text-[var(--va-muted)]">Chatly Voice AI · v2.0</p>
        <p className="mt-0.5 text-[11px] text-[var(--va-muted)] opacity-75">
          Real-time voice intelligence with grounded research
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  MAIN
// ─────────────────────────────────────────────────────────────
export default function SettingsPanel(props: SettingsPanelProps) {
  const { onClose } = props;
  const [activeCategory, setActiveCategory] = useState<CategoryId | null>(null);

  const activeMeta = activeCategory ? CATEGORIES.find((c) => c.id === activeCategory) : null;

  function renderContent(id: CategoryId) {
    switch (id) {
      case "account":
        return <AccountPane p={props} />;
      case "voice_audio":
        return <VoiceAudioPane p={props} />;
      case "ai_chat":
        return <AiChatPane p={props} />;
      case "appearance":
        return <AppearancePane p={props} />;
      case "memory":
        return <MemoryPane p={props} />;
      case "about":
        return <AboutPane p={props} />;
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="mb-5 flex shrink-0 items-start justify-between gap-3 border-b border-[var(--va-border)] pb-4">
        <div className="min-w-0">
          <h2 className="va-serif text-xl font-semibold tracking-tight text-[var(--va-ink)] leading-tight">
            {activeMeta ? activeMeta.label : "Settings"}
          </h2>
          <p className="mt-0.5 truncate text-xs text-[var(--va-muted)]">
            {activeMeta ? activeMeta.description : "Configure voice, persona, theme and account"}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] text-[var(--va-muted)] transition hover:text-[var(--va-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {activeCategory === null ? (
          <div className="space-y-1.5 pb-6">
            {CATEGORIES.map((cat) => {
              const Icon = cat.Icon;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  className="group flex w-full cursor-pointer items-center gap-3.5 rounded-xl border border-[var(--va-border)] bg-[var(--va-surface)] px-4 py-3.5 text-left transition hover:bg-[var(--va-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--va-accent)]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--va-border)] bg-[var(--va-canvas)] text-[var(--va-ink)]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--va-ink)]">{cat.label}</p>
                    <p className="truncate text-xs text-[var(--va-muted)]">{cat.description}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--va-muted)] transition-transform group-hover:translate-x-0.5" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="pb-6">
            <button
              type="button"
              onClick={() => setActiveCategory(null)}
              className="mb-5 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[var(--va-muted)] transition hover:text-[var(--va-ink)]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              All settings
            </button>
            {renderContent(activeCategory)}
          </div>
        )}
      </div>
    </div>
  );
}
