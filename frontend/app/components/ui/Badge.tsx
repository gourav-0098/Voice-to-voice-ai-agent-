"use client";

import * as React from "react";

const badgeStyles = {
  base: "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors",
  variant: {
    default: "border-slate-200 bg-slate-100 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300",
    secondary: "border-slate-200 bg-slate-200 text-slate-600 dark:border-white/10 dark:bg-white/10 dark:text-zinc-400",
    success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/5 dark:text-emerald-300",
    warning: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/5 dark:text-amber-300",
    destructive: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:border-rose-500/20 dark:bg-rose-500/5 dark:text-rose-300",
    info: "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:border-cyan-500/20 dark:bg-cyan-500/5 dark:text-cyan-300",
    purple: "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:border-purple-500/20 dark:bg-purple-500/5 dark:text-purple-300",
  },
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: keyof typeof badgeStyles.variant;
}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant = "default", ...props }, ref) => {
    const cls = [badgeStyles.base, badgeStyles.variant[variant], className]
      .filter(Boolean)
      .join(" ");
    return <span ref={ref} className={cls} {...props} />;
  }
);
Badge.displayName = "Badge";

export { Badge };
