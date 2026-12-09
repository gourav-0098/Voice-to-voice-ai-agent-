"use client";

import * as React from "react";

const buttonStyles = {
  base:
    "inline-flex items-center justify-center rounded-2xl text-sm font-medium transition-all duration-200 outline-none disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] touch-manipulation select-none focus-visible:ring-2 focus-visible:ring-emerald-500/50",
  variant: {
    default:
      "bg-emerald-600 text-white shadow-emerald-600/25 hover:bg-emerald-700 dark:bg-emerald-500 dark:text-black dark:hover:bg-emerald-400",
    destructive:
      "bg-rose-500 text-white shadow-rose-500/25 hover:bg-rose-600 dark:bg-rose-400 dark:text-black",
    outline:
      "border border-slate-200 bg-white text-slate-900 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10",
    secondary:
      "bg-slate-100 text-slate-900 hover:bg-slate-200 dark:bg-white/5 dark:text-white dark:hover:bg-white/10",
    ghost:
      "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-white/10",
    success:
      "bg-emerald-500 text-white shadow-emerald-500/25 hover:bg-emerald-600 dark:bg-emerald-400 dark:text-black",
    warning:
      "bg-amber-500 text-white shadow-amber-500/25 hover:bg-amber-600 dark:bg-amber-400 dark:text-black",
  },
  size: {
    sm: "h-8 px-3 text-xs",
    md: "h-10 px-4 py-2",
    lg: "h-12 px-6 text-base",
    xl: "h-14 px-8 text-lg",
    full: "h-10 w-full px-4",
  },
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof buttonStyles.variant;
  size?: keyof typeof buttonStyles.size;
  fullWidth?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", fullWidth = false, ...props }, ref) => {
    const cls = [
      buttonStyles.base,
      buttonStyles.variant[variant],
      buttonStyles.size[size],
      fullWidth && "w-full",
      className,
    ]
      .filter(Boolean)
      .join(" ");

    return <button ref={ref} className={cls} {...props} />;
  }
);
Button.displayName = "Button";

export { Button };
