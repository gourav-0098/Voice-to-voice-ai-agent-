"use client";

import * as React from "react";

type ToastVariant = "default" | "destructive" | "success" | "warning";

export type Toast = {
  id: string;
  title?: string;
  description?: string;
  variant?: ToastVariant;
};

const TOAST_LIMIT = 5;
const TOAST_REMOVE_DELAY = 5000;

export function useToast() {
  const [toasts, setToasts] = React.useState<Toast[]>([]);

  const toast = ({ title, description, variant = "default" }: Omit<Toast, "id">) => {
    const id = Math.random().toString(36).substring(2, 9);
    const newToast: Toast = { id, title, description, variant };

    setToasts((prev) => [newToast, ...prev].slice(0, TOAST_LIMIT));

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, TOAST_REMOVE_DELAY);

    return {
      id,
      dismiss: () => setToasts((prev) => prev.filter((t) => t.id !== id)),
    };
  };

  return { toasts, toast };
}

export type { ToastVariant };

