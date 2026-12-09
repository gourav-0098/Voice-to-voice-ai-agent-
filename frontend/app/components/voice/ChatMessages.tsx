"use client";

import { ChatMessage } from "./ChatMessage";

export interface ChatMessagesProps {
  messages: any[];
  isDark: boolean;
  currentUser: { name?: string; email?: string } | null;
  onCopy: (text: string, id: string) => void;
  copiedId: string | null;
  isAiLoading: boolean;
}

export function ChatMessages({
  messages,
  isDark,
  currentUser,
  onCopy,
  copiedId,
  isAiLoading,
}: ChatMessagesProps) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
      {messages.length === 0 && (
        <div className="flex flex-col items-center justify-center h-full text-center opacity-50">
          <span className="text-4xl mb-4">👋</span>
          <p className="text-sm text-slate-500 dark:text-zinc-500">Start a conversation by speaking or typing.</p>
        </div>
      )}

      {messages.map((m, idx) => (
        <ChatMessage
          key={m.id || `msg-${idx}`}
          message={m}
          isDark={isDark}
          currentUser={currentUser}
          onCopy={onCopy}
          copiedId={copiedId}
        />
      ))}

      {isAiLoading && messages[messages.length - 1]?.sender === "user" && (
        <div className="flex gap-3 items-center py-4 animate-in fade-in slide-in-from-bottom-2 duration-300">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-black font-bold text-xs">
            AI
          </div>
          <div className="rounded-2xl px-4 py-3 text-xs flex items-center gap-2 bg-white/5 dark:bg-zinc-900 border border-white/10 dark:border-white/10 text-white">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
            <span className="text-zinc-300">Chatly is thinking and preparing your response…</span>
          </div>
        </div>
      )}
    </div>
  );
}
