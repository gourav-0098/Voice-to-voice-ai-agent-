"use client";

import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

export interface ChatMessageProps {
  message: {
    id: string;
    sender: "user" | "ai";
    text: string;
    timestamp: string | Date;
    model?: string;
    audio?: string;
    toolUsed?: any;
    ragSource?: string | null;
    factCheck?: any;
    thinkingSteps?: any[];
  };
  isDark: boolean;
  currentUser?: { name?: string; email?: string } | null;
  onCopy?: (text: string, id: string) => void;
  copiedId: string | null;
}

const formatTime = (ts: string | Date) => {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

export function ChatMessage({ message, isDark, currentUser, onCopy, copiedId }: ChatMessageProps) {
  const isUser = message.sender === "user";
  const time = formatTime(message.timestamp);
  const isCopied = copiedId === message.id;

  const userAvatarBg = isDark ? "bg-white/10 border-white/10 text-white" : "bg-zinc-800 text-white border border-white/10";
  const aiAvatarBg = isDark ? "bg-gradient-to-tr from-emerald-500 to-teal-400 text-black" : "bg-gradient-to-tr from-emerald-500 to-teal-400 text-black";
  const bubbleBg = isDark
    ? isUser
      ? "bg-white/5 border-white/10 text-white"
      : "bg-zinc-900 border-white/10 text-white"
    : isUser
    ? "bg-slate-100 border-slate-200 text-slate-900"
    : "bg-white border-slate-200 text-slate-900";

  return (
    <div className="flex w-full flex-col md:flex-row gap-4 md:gap-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
      {isUser ? (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl text-white font-bold text-xs border border-white/10">
          {currentUser?.name?.charAt(0) || "U"}
        </div>
      ) : (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl text-white font-bold text-xs">
          🤖
        </div>
      )}

      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${isUser ? "text-slate-500 dark:text-zinc-500" : "text-emerald-600 dark:text-emerald-400"}`}>
              {isUser ? "You" : "Chatly AI"}
            </span>
            <span className="text-[10px] text-slate-400 dark:text-zinc-500">{time}</span>
          </div>
        </div>

        <div
          className={`rounded-2xl border px-4 py-3 text-sm leading-relaxed shadow-xs ${bubbleBg}`}
        >
          {message.text}
        </div>

        {message.factCheck && (
          <div className="mt-3 rounded-xl border p-3 animate-in fade-in zoom-in duration-300">
            <div className="flex items-start gap-2 mb-2">
              <Badge variant="info" className="text-[10px]">
                🔍 Fact-Checked
              </Badge>
              <Badge
                variant={
                  (message.factCheck.credibilityScore ?? 70) >= 80 ? "success" : (message.factCheck.credibilityScore ?? 70) >= 50 ? "warning" : "destructive"
                }
                className="text-[10px]"
              >
                {Math.round(message.factCheck.credibilityScore ?? 70)}% Credible
              </Badge>
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">{message.factCheck.explanation || ""}</p>
            {message.factCheck.primaryCitation?.url && (
              <a
                href={message.factCheck.primaryCitation.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
              >
                View Source ↗
              </a>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 mt-2.5 opacity-60 hover:opacity-100 transition">
          <button
            type="button"
            onClick={() => onCopy?.(message.text, message.id)}
            className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-white/10 text-slate-400 dark:text-zinc-400 transition"
            title="Copy"
          >
            {isCopied ? "✓" : "📋"}
          </button>
        </div>
      </div>

      {!isUser && (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl">
          {aiAvatarBg ? (
            <span className={`text-black font-bold text-xs ${aiAvatarBg}`}>🤖</span>
          ) : (
            <span className="text-white font-bold text-xs bg-gradient-to-tr from-emerald-500 to-teal-400">🤖</span>
          )}
        </div>
      )}
    </div>
  );
}
