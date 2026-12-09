"use client";

import * as React from "react";

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "text" | "circular" | "rectangular" | "chip";
  width?: string | number;
  height?: string | number;
}

const Skeleton = React.forwardRef<HTMLDivElement, SkeletonProps>(
  ({ className, variant = "text", width, height, ...props }, ref) => {
    const baseStyles =
      "animate-pulse bg-slate-200 dark:bg-white/10 rounded overflow-hidden";
    const variants: Record<string, string> = {
      text: "h-4 w-full",
      circular: "h-10 w-10 rounded-full",
      rectangular: "h-4 w-full",
      chip: "h-8 w-24 rounded-xl",
    };

    return (
      <div
        ref={ref}
        className={`relative ${baseStyles} ${variants[variant]} ${width ? `w-[${typeof width === "number" ? width + "px" : width}]` : ""} ${
          height ? `h-[${typeof height === "number" ? height + "px" : height}]` : ""
        } ${className}`}
        {...props}
      />
    );
  }
);
Skeleton.displayName = "Skeleton";

export { Skeleton };

export function SkeletonText({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} variant="text" width={i === lines - 1 ? "60%" : "100%"} />
      ))}
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white dark:border-white/10 dark:bg-zinc-900 p-6">
      <div className="space-y-4">
        <Skeleton variant="chip" />
        <Skeleton variant="text" width="100%" />
        <Skeleton variant="text" width="80%" />
        <div className="grid grid-cols-2 gap-4">
          <Skeleton variant="text" width="100%" height={40} />
          <Skeleton variant="text" width="100%" height={40} />
        </div>
      </div>
    </div>
  );
}
