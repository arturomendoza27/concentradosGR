"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "sm:max-w-md",
  md: "sm:max-w-xl",
  lg: "sm:max-w-3xl",
  xl: "sm:max-w-5xl",
  full: "sm:max-w-6xl",
};

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  hideClose = false,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof SIZES;
  hideClose?: boolean;
  className?: string;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center sm:p-5">
      <button
        type="button"
        aria-label="Cerrar"
        className="absolute inset-0 cursor-default bg-ink/50 backdrop-blur-[3px]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Diálogo"}
        className={cn(
          "relative z-10 flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[2rem] bg-white shadow-2xl animate-[modalIn_.2s_ease-out] sm:rounded-[2rem]",
          SIZES[size],
          className,
        )}
      >
        {title || !hideClose ? (
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-ink/[0.06] px-5 pb-4 pt-5 sm:px-7 sm:pt-6">
            <div className="min-w-0">
              {title ? (
                <h2 className="font-display text-2xl font-semibold leading-tight tracking-tight text-ink">{title}</h2>
              ) : null}
              {description ? <p className="mt-1.5 text-sm leading-relaxed text-ink/55">{description}</p> : null}
            </div>
            {!hideClose ? (
              <button
                type="button"
                aria-label="Cerrar"
                onClick={onClose}
                className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-ink/45 transition hover:bg-ink/5 hover:text-ink"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">{children}</div>
        {footer ? (
          <div className="shrink-0 border-t border-ink/[0.06] bg-stone-50/70 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-7 sm:pb-5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "primary",
  loading,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger" | "amber";
  loading?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-12 items-center justify-center rounded-2xl border border-ink/10 bg-white px-5 text-sm font-semibold text-ink/70 transition hover:bg-stone-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => void onConfirm()}
            disabled={loading}
            className={cn(
              "inline-flex h-12 items-center justify-center rounded-2xl px-5 text-sm font-semibold text-white transition disabled:opacity-50",
              tone === "danger" ? "bg-danger hover:bg-[#a43022]" : tone === "amber" ? "bg-amber-500 hover:bg-amber-600" : "bg-forest-700 hover:bg-forest-800",
            )}
          >
            {loading ? "Procesando…" : confirmLabel}
          </button>
        </div>
      }
    >
      {description ? null : <p className="text-sm text-ink/60">Esta acción quedará registrada en la auditoría.</p>}
    </Modal>
  );
}
