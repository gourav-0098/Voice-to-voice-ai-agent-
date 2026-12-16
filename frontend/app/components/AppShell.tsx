"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import {
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  MessageSquare,
  Mic,
  LayoutDashboard,
  Shield,
  Plus,
} from "lucide-react";
import { VoiceAuraLogo } from "./VoiceAuraHeader";

const THEME_OPTIONS = ["light", "dark", "system"] as const;

export interface AppShellProps {
  activeRoute: "chat" | "voice" | "dashboard" | "admin";
  title: string;
  subtitle?: string;
  onNewConversation?: () => void;
  newConversationLabel?: string;
  sidebarExtra?: React.ReactNode;
  headerActions?: React.ReactNode;
  userInfo?: { name?: string; email?: string } | null;
  dataMode?: "persona" | "research";
  children: React.ReactNode;
}

export function AppShell({
  activeRoute,
  title,
  subtitle,
  onNewConversation,
  newConversationLabel = "New conversation",
  sidebarExtra,
  headerActions,
  userInfo,
  dataMode,
  children,
}: AppShellProps) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted ? resolvedTheme === "dark" : false;
  const currentTheme =
    mounted && THEME_OPTIONS.includes((theme as any) || "system")
      ? (theme as "light" | "dark" | "system")
      : "light";

  const navItems: Array<{
    key: "chat" | "voice" | "dashboard" | "admin";
    label: string;
    href: string;
    Icon: any;
  }> = [
    { key: "chat", label: "Chat", href: "/chat", Icon: MessageSquare },
    { key: "voice", label: "Voice Studio", href: "/voice", Icon: Mic },
    { key: "dashboard", label: "Dashboard", href: "/dashboard", Icon: LayoutDashboard },
    { key: "admin", label: "Admin", href: "/admin", Icon: Shield },
  ];

  const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => (
    <div className="flex h-full flex-col justify-between p-3">
      <div className="space-y-4">
        {/* Brand + Collapse Toggle */}
        <div className="flex items-center justify-between px-1.5 pt-1">
          {(!collapsed || isMobile) && <VoiceAuraLogo href="/" />}
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="rounded-lg p-1.5 text-[var(--va-muted)] hover:bg-[var(--va-elevated)] hover:text-[var(--va-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="rounded-lg p-1.5 text-[var(--va-muted)] hover:bg-[var(--va-elevated)] hover:text-[var(--va-ink)] cursor-pointer"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          )}
        </div>

        {/* New Conversation Action */}
        {onNewConversation && (
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              if (isMobile) setMobileOpen(false);
            }}
            className={`va-btn-primary flex w-full items-center justify-center gap-2 py-2.5 text-xs shadow-xs cursor-pointer ${
              collapsed && !isMobile ? "px-2" : "px-3.5"
            }`}
            title={newConversationLabel}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            {(!collapsed || isMobile) && <span>{newConversationLabel}</span>}
          </button>
        )}

        {/* Primary Navigation */}
        <nav aria-label="Workspace navigation" className="space-y-1">
          {navItems.map(({ key, label, href, Icon }) => {
            const active = key === activeRoute;
            return (
              <Link
                key={key}
                href={href}
                onClick={() => isMobile && setMobileOpen(false)}
                title={collapsed && !isMobile ? label : undefined}
                className={`relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition ${
                  active
                    ? "bg-[var(--va-elevated)] text-[var(--va-ink)] after:absolute after:left-0 after:top-2 after:bottom-2 after:w-[3px] after:rounded-full after:bg-[var(--va-accent)]"
                    : "text-[var(--va-muted)] hover:bg-[var(--va-elevated)]/60 hover:text-[var(--va-ink)]"
                } ${collapsed && !isMobile ? "justify-center" : ""}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {(!collapsed || isMobile) && <span>{label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Optional History / Extra Slot */}
        {(!collapsed || isMobile) && sidebarExtra && (
          <div className="border-t border-[var(--va-border)] pt-3">{sidebarExtra}</div>
        )}
      </div>

      {/* Bottom Profile & Theme */}
      <div className="space-y-2 border-t border-[var(--va-border)] pt-3">
        {(!collapsed || isMobile) && (
          <div
            role="group"
            aria-label="Theme preference"
            className="grid grid-cols-3 rounded-xl border border-[var(--va-border)] bg-[var(--va-elevated)] p-0.5 text-[11px] font-semibold"
          >
            {THEME_OPTIONS.map((opt) => {
              const selected = currentTheme === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setTheme(opt)}
                  aria-pressed={selected}
                  className={`rounded-lg py-1 capitalize transition cursor-pointer ${
                    selected
                      ? "bg-[var(--va-surface)] text-[var(--va-ink)] shadow-xs"
                      : "text-[var(--va-muted)] hover:text-[var(--va-ink)]"
                  }`}
                >
                  {opt === "system" ? "Auto" : opt}
                </button>
              );
            })}
          </div>
        )}

        <Link
          href={userInfo ? "/dashboard" : "/login"}
          className={`flex items-center gap-2.5 rounded-xl border border-[var(--va-border)] bg-[var(--va-surface)] p-2 text-xs transition hover:bg-[var(--va-elevated)] ${
            collapsed && !isMobile ? "justify-center" : ""
          }`}
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--va-cta-bg)] text-[var(--va-cta-ink)] text-[11px] font-bold">
            {userInfo?.name ? userInfo.name[0].toUpperCase() : "G"}
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-[var(--va-ink)]">
                {userInfo?.name || "Guest Studio"}
              </p>
              <p className="truncate text-[10px] text-[var(--va-muted)]">
                {userInfo?.email || "Sign in to sync"}
              </p>
            </div>
          )}
        </Link>
      </div>
    </div>
  );

  return (
    <div
      data-theme={isDark ? "dark" : "light"}
      data-mode={dataMode}
      className="va-shell va-backdrop-dots flex h-screen w-full overflow-hidden bg-[var(--va-canvas)] text-[var(--va-ink)] transition-colors duration-200"
    >
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden md:flex shrink-0 flex-col border-r border-[var(--va-border)] bg-[var(--va-surface)] transition-all duration-200 ${
          collapsed ? "w-16" : "w-64"
        }`}
      >
        <SidebarContent />
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] border-r border-[var(--va-border)] bg-[var(--va-surface)] shadow-2xl">
            <SidebarContent isMobile />
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Context-Aware Page Header */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--va-border)] bg-[var(--va-surface)]/90 px-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex md:hidden rounded-lg border border-[var(--va-border)] bg-[var(--va-surface)] p-1.5 text-[var(--va-ink)]"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="va-serif truncate text-base sm:text-lg font-semibold text-[var(--va-ink)] leading-tight">
                {title}
              </h1>
              {subtitle && (
                <p className="hidden sm:block truncate text-[11px] text-[var(--va-muted)]">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          {headerActions && (
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">{headerActions}</div>
          )}
        </header>

        {/* Workspace Body */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">{children}</div>
      </div>
    </div>
  );
}
