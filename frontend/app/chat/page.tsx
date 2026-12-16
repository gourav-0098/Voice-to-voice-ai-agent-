"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { API_BASE } from "../config";
import { AppShell } from "../components/AppShell";
import { ChatComposer } from "../components/chat/ChatComposer";
import "../styles/voice-aura.css";

interface ChatMessage {
  id: string;
  sender: "user" | "ai";
  text: string;
  timestamp: string | Date;
  model?: string;
  ragSource?: string | null;
  factCheck?: {
    credibilityScore?: number;
    verdict?: string;
    verdictLabel?: string;
    explanation?: string;
  } | null;
}

export default function ChatPage() {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [inputMessage, setInputMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [operatingMode, setOperatingMode] = useState<"FAST" | "SEARCH">("FAST");
  const [effortLevel, setEffortLevel] = useState<"LOW" | "MEDIUM" | "HIGH" | "MAX">("MEDIUM");
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<{ name: string; email: string } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("chatly_user");
      const token = localStorage.getItem("chatly_token");
      if (stored) {
        try {
          setCurrentUser(JSON.parse(stored));
        } catch (_) {}
      }

      // Fetch saved conversation history
      if (token) {
        fetch(`${API_BASE}/api/voice/history`, {
          headers: { Authorization: `Bearer ${token}` },
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (data?.messages && Array.isArray(data.messages) && data.messages.length > 0) {
              setMessages(
                data.messages.map((m: any, idx: number) => ({
                  id: `history-${idx}-${Date.now()}`,
                  sender: m.sender || (m.role === "user" ? "user" : "ai"),
                  text: m.text,
                  timestamp: m.timestamp || new Date(),
                  toolUsed: m.toolUsed || null,
                }))
              );
            } else {
              // Welcome greeting if fresh
              setMessages([
                {
                  id: "welcome-1",
                  sender: "ai",
                  text: "Hello! 👋 I'm Chatly AI. You can chat with me, brainstorm ideas, research facts, or analyze complex data. How can I assist you today?",
                  timestamp: new Date(),
                },
              ]);
            }
          })
          .catch(() => {
            setMessages([
              {
                id: "welcome-1",
                sender: "ai",
                text: "Hello! 👋 I'm Chatly AI. How can I assist you today?",
                timestamp: new Date(),
              },
            ]);
          });
      } else {
        setMessages([
          {
            id: "welcome-1",
            sender: "ai",
            text: "Hello! 👋 I'm Chatly AI. How can I assist you today? (Sign in to save multi-turn conversation history across devices.)",
            timestamp: new Date(),
          },
        ]);
      }
    }
  }, []);

  const isDark = mounted ? resolvedTheme === "dark" : true;

  // Auto-scroll to bottom of chat
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isAiLoading]);

  // Start a new chat session
  const handleNewChat = async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const token = typeof window !== "undefined" ? localStorage.getItem("chatly_token") : null;
    if (token) {
      try {
        await fetch(`${API_BASE}/api/voice/history`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch (_) {}
    }
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        sender: "ai",
        text: "New chat initialized! What would you like to explore or solve?",
        timestamp: new Date(),
      },
    ]);
    setError(null);
  };

  // Submit message to Chatly backend
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptText = inputMessage.trim();
    if (!promptText || isAiLoading) return;

    setInputMessage("");
    setError(null);

    const token = typeof window !== "undefined" ? localStorage.getItem("chatly_token") : null;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      text: promptText,
      timestamp: new Date(),
    };

    const aiMsgId = `ai-${Date.now()}`;
    const initialAiMsg: ChatMessage = {
      id: aiMsgId,
      sender: "ai",
      text: "",
      timestamp: new Date(),
      model: operatingMode === "SEARCH" ? "Chatly Deep Research" : "Chatly Ultra",
    };

    setMessages((prev) => [...prev, userMsg, initialAiMsg]);
    setIsAiLoading(true);

    const historyPayload = messages
      .filter((m) => m.text && m.text.trim())
      .slice(-8)
      .map((m) => ({
        role: m.sender === "user" ? "user" : "assistant",
        sender: m.sender,
        text: m.text.trim(),
      }));

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      // 1. Try Streaming SSE Endpoint
      const response = await fetch(`${API_BASE}/api/voice/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          text: promptText,
          message: promptText,
          history: historyPayload,
          mode: operatingMode,
          effort: effortLevel,
          thinkingMode: operatingMode === "SEARCH",
        }),
      });

      if (response.status === 429) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Rate limit reached. Please wait before asking more questions.");
      }

      if (!response.ok || !response.body) {
        throw new Error(`Server returned status ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let accumulatedText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });

        const events = sseBuffer.split("\n\n");
        sseBuffer = events.pop() || "";

        for (const rawEv of events) {
          const lines = rawEv.split("\n");
          let eventType = "message";
          let dataStr = "";
          for (const line of lines) {
            if (line.startsWith("event:")) eventType = line.slice(6).trim();
            if (line.startsWith("data:")) dataStr = line.slice(5).trim();
          }

          if (dataStr) {
            try {
              const parsed = JSON.parse(dataStr);
              if (eventType === "token" && parsed.token) {
                accumulatedText += parsed.token;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === aiMsgId ? { ...m, text: accumulatedText } : m
                  )
                );
              } else if (eventType === "factcheck") {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === aiMsgId ? { ...m, factCheck: parsed } : m
                  )
                );
              }
            } catch (_) {}
          }
        }
      }

      if (!accumulatedText.trim()) {
        // Fallback to standard /api/voice if stream completed without tokens
        const fallbackRes = await fetch(`${API_BASE}/api/voice`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            text: promptText,
            history: historyPayload,
            operatingMode,
            effort: effortLevel,
          }),
        });
        const fallbackData = await fallbackRes.json();
        const reply = fallbackData.text || fallbackData.response || "I have analyzed your request.";
        setMessages((prev) =>
          prev.map((m) => (m.id === aiMsgId ? { ...m, text: reply } : m))
        );
      }
    } catch (err: any) {
      if (err.name === "AbortError") return;

      console.warn("Stream error, falling back to standard API:", err);
      // Fallback
      try {
        const fallbackRes = await fetch(`${API_BASE}/api/voice`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            text: promptText,
            history: historyPayload,
            operatingMode,
          }),
        });

        if (!fallbackRes.ok) {
          const errData = await fallbackRes.json().catch(() => ({}));
          throw new Error(errData.error || "Failed to communicate with Chatly AI.");
        }

        const fallbackData = await fallbackRes.json();
        const reply = fallbackData.text || fallbackData.response || "No response received.";
        setMessages((prev) =>
          prev.map((m) => (m.id === aiMsgId ? { ...m, text: reply } : m))
        );
      } catch (finalErr: any) {
        setError(finalErr.message || "Something went wrong. Please check connection.");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiMsgId
              ? {
                  ...m,
                  text: "⚠️ Sorry, I could not complete your request. Please ensure the backend is running and try again.",
                }
              : m
          )
        );
      }
    } finally {
      setIsAiLoading(false);
      abortControllerRef.current = null;
    }
  };

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
    setIsAiLoading(false);
  };

  const isEmptyState = messages.length === 0 || (messages.length === 1 && messages[0]?.id === "welcome");

  return (
    <AppShell
      activeRoute="chat"
      title={operatingMode === "SEARCH" ? "Research Chat" : "Chatly Chat"}
      subtitle={
        operatingMode === "SEARCH"
          ? "Web-grounded synthesis with verifiable citations"
          : "Conversational AI workspace"
      }
      onNewConversation={handleNewChat}
      newConversationLabel="New chat"
      userInfo={currentUser}
      dataMode={operatingMode === "SEARCH" ? "research" : "persona"}
      headerActions={
        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center rounded-full border border-[var(--va-border)] bg-[var(--va-surface-muted)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setOperatingMode("FAST")}
              className={`rounded-full px-3 py-1 font-medium transition cursor-pointer ${
                operatingMode === "FAST"
                  ? "bg-[var(--va-surface)] text-[var(--va-ink)] shadow-2xs"
                  : "text-[var(--va-ink-muted)] hover:text-[var(--va-ink)]"
              }`}
            >
              Conversational
            </button>
            <button
              type="button"
              onClick={() => setOperatingMode("SEARCH")}
              className={`rounded-full px-3 py-1 font-medium transition cursor-pointer ${
                operatingMode === "SEARCH"
                  ? "bg-[var(--va-surface)] text-[var(--va-accent)] shadow-2xs"
                  : "text-[var(--va-ink-muted)] hover:text-[var(--va-ink)]"
              }`}
            >
              Research
            </button>
          </div>
          <Link
            href="/voice"
            className="va-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
          >
            <span>Voice Studio</span>
          </Link>
        </div>
      }
      sidebarExtra={
        <div>
          <p className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--va-ink-muted)]">
            Quick Starters
          </p>
          <div className="space-y-1">
            {[
              "Synthesize meeting notes into 5 bullets",
              "Compare India's GDP growth with China",
              "Explain Article 370 legal history",
              "Draft a concise product launch memo",
            ].map((topic, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setInputMessage(topic)}
                className="w-full truncate rounded-lg px-2.5 py-2 text-left text-xs text-[var(--va-ink-muted)] transition hover:bg-[var(--va-surface-muted)] hover:text-[var(--va-ink)] cursor-pointer"
              >
                {topic}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        {error && (
          <div className="mx-auto mt-3 w-full max-w-3xl px-4">
            <div className="flex items-center justify-between rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-400">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="ml-3 font-semibold hover:opacity-75 cursor-pointer"
                aria-label="Dismiss error"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Messages Stream */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            {isEmptyState && (
              <div className="va-card relative overflow-hidden p-6 sm:p-8">
                <div className="va-backdrop-dots pointer-events-none absolute inset-0 opacity-40" />
                <div className="relative z-10 max-w-xl">
                  <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[var(--va-border)] bg-[var(--va-surface-muted)] px-3 py-1 text-[11px] font-medium text-[var(--va-ink-muted)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--va-accent)]" />
                    <span>{operatingMode === "SEARCH" ? "Research Mode" : "Conversational Mode"}</span>
                  </div>
                  <h2 className="va-serif text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--va-ink)]">
                    What would you like to explore?
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--va-ink-muted)]">
                    Ask a quick question in Conversational mode, switch to Research for verified sources and citations, or open Voice Studio for live speech.
                  </p>
                  <div className="mt-5 flex flex-wrap gap-2">
                    {[
                      { label: "Compare India & China GDP", mode: "SEARCH" as const },
                      { label: "Summarize a topic clearly", mode: "FAST" as const },
                      { label: "Fact-check a recent claim", mode: "SEARCH" as const },
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setOperatingMode(item.mode);
                          setInputMessage(item.label);
                        }}
                        className="va-btn-secondary px-3 py-1.5 text-xs font-medium cursor-pointer"
                      >
                        {item.label}
                      </button>
                    ))}
                    <Link
                      href="/voice"
                      className="va-btn-primary px-3.5 py-1.5 text-xs font-medium"
                    >
                      Open Voice Studio
                    </Link>
                  </div>
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.sender === "user";
              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 sm:gap-4 ${isUser ? "justify-end" : "justify-start"}`}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] text-[11px] font-semibold text-[var(--va-ink)]">
                      AI
                    </div>
                  )}

                  <div className={`flex max-w-[88%] sm:max-w-[82%] flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div
                      className={`px-4 py-3 text-sm leading-relaxed ${
                        isUser
                          ? "rounded-2xl rounded-br-xs bg-[var(--va-ink)] text-[var(--va-canvas)]"
                          : "va-card rounded-2xl rounded-tl-xs text-[var(--va-ink)]"
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{msg.text || (isAiLoading ? "..." : "")}</p>

                      {msg.factCheck && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--va-border)] pt-2.5 text-xs">
                          <span className="font-semibold text-[var(--va-accent)]">
                            Credibility {msg.factCheck.credibilityScore}%
                          </span>
                          {msg.factCheck.verdictLabel && (
                            <span className="text-[var(--va-ink-muted)]">{msg.factCheck.verdictLabel}</span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mt-1.5 flex items-center gap-3 px-1 text-[11px] text-[var(--va-ink-muted)]">
                      <span>
                        {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                      {!isUser && msg.text && (
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg.id, msg.text)}
                          className="font-medium hover:text-[var(--va-ink)] transition cursor-pointer"
                        >
                          {copiedId === msg.id ? "Copied" : "Copy"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {isAiLoading && messages[messages.length - 1]?.sender === "user" && (
              <div className="flex items-center gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--va-border)] bg-[var(--va-surface)] text-[11px] font-semibold text-[var(--va-ink)]">
                  AI
                </div>
                <div className="va-card flex items-center gap-2.5 rounded-2xl px-4 py-2.5 text-xs text-[var(--va-ink-muted)]">
                  <span className="h-2 w-2 rounded-full bg-[var(--va-accent)] animate-pulse" />
                  <span>
                    {operatingMode === "SEARCH"
                      ? "Searching sources and synthesizing answer..."
                      : "Thinking..."}
                  </span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Docked Voice Aura Composer */}
        <div className="shrink-0 border-t border-[var(--va-border)] bg-[var(--va-surface)]/90 px-3 py-3 backdrop-blur-md sm:px-6 sm:py-4">
          <div className="mx-auto max-w-3xl">
            <ChatComposer
              value={inputMessage}
              onChange={setInputMessage}
              onSubmit={(e) => handleSendMessage(e ?? ({ preventDefault: () => {} } as React.FormEvent))}
              onStop={handleStopGeneration}
              isLoading={isAiLoading}
              operatingMode={operatingMode}
              onModeChange={setOperatingMode}
            />
            <p className="mt-2 text-center text-[11px] text-[var(--va-ink-muted)]">
              Chatly can research, synthesize, and cite verified facts. Verify critical numbers.
            </p>
          </div>
        </div>
      </div>
    </AppShell>
  );
}