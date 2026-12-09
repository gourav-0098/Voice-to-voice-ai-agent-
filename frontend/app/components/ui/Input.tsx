"use client";

import * as React from "react";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, helperText, leftIcon, rightIcon, id, ...props }, ref) => {
    const inputId = id || React.useId();
    const hasError = !!error;
    const hasLabel = !!label;

    return (
      <div className="w-full space-y-1.5">
        {hasLabel && (
          <label
            htmlFor={inputId}
            className="text-xs font-semibold text-slate-600 dark:text-zinc-300 uppercase tracking-wider tracking-tighter"
          >
            {label}
          </label>
        )}
        <div className="relative">
          {leftIcon && (
            <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500 pointer-events-none">
              {leftIcon}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            className={`flex h-10 w-full rounded-2xl border px-3 pl-10 pr-3 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 dark:placeholder:text-zinc-500
            ${hasError
              ? "border-rose-500 bg-rose-50/50 dark:border-rose-500/30 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20"
              : "border-slate-200 bg-white text-slate-900 dark:border-white/10 dark:bg-white/5 dark:text-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"}
            ${rightIcon ? "pr-10" : ""}
            ${leftIcon ? "pl-10" : ""}
            ${className ?? ""}`}
            {...props}
          />
          {rightIcon && (
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500 pointer-events-none">
              {rightIcon}
            </div>
          )}
        </div>
        {error && (
          <p className="text-xs text-rose-500 dark:text-rose-400">{error}</p>
        )}
        {helperText && !error && (
          <p className="text-xs text-slate-500 dark:text-zinc-500">{helperText}</p>
        )}
      </div>
    );
  }
);
Input.displayName = "Input";

export { Input };
