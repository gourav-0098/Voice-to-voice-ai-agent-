"use client";

import * as React from "react";
import { useToast } from "./use-toast";
import { Badge } from "./Badge";

export function ToastContainer() {
  const { toasts } = useToast();

  const variantStyles: Record<string, string> = {
    default:
      "bg-white dark:bg-zinc-900 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white",
    destructive:
      "bg-rose-500/95 text-white border border-rose-500/30",
    success:
      "bg-emerald-500 text-black border border-emerald-500/30",
    warning:
      "bg-amber-500 text-black border border-amber-500/30",
  };

  const variantIcons: Record<string, string> = {
    default: "ℹ",
    destructive: "⚠",
    success: "✓",
    warning: "!",
  };

  return (
    <div className="fixed top-4 right-4 z-[100] flex flex-col gap-2 pointer-events-none w-full max-w-xs">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto animate-in slide-in-from-top-2 duration-200 fade-in zoom-in ${variantStyles[t.variant || "default"]} rounded-2xl p-4 shadow-2xl min-w-[280px]`}
        >
          <div className="flex items-start gap-3">
            <div className="shrink-0 mt-0.5">
              <span>{variantIcons[t.variant || "default"]}</span>
            </div>
            <div className="min-w-0 flex-1">
              {t.title && <p className="text-sm font-semibold">{t.title}</p>}
              {t.description && (
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5 leading-relaxed">{t.description}</p>
              )}
            </div>
            <button
              onClick={() => {}}
              className="absolute top-2 right-2 opacity-50 hover:opacity-100 transition text-slate-400 dark:text-zinc-500"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

