import type { ReactNode } from "react";
import Link from "next/link";
import { Loader2, Sprout, Wheat } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonClasses } from "./button";

export function LogoMark({ size = "md", className }: { size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
  const sizes = {
    sm: "h-9 w-9 rounded-xl text-base",
    md: "h-11 w-11 rounded-2xl",
    lg: "h-14 w-14 rounded-2xl",
    xl: "h-20 w-20 rounded-[1.75rem]",
  };
  const icons = { sm: "h-5 w-5", md: "h-5 w-5", lg: "h-7 w-7", xl: "h-10 w-10" };
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-forest-800 text-amber-300 shadow-soft",
        sizes[size],
        className,
      )}
      aria-hidden
    >
      <span className="absolute -right-3 -top-3 h-8 w-8 rounded-full bg-amber-400/25 blur-[2px]" />
      <span className="absolute -bottom-2 -left-2 h-6 w-6 rounded-full bg-emerald-300/20 blur-[2px]" />
      <Wheat className={cn("relative", icons[size])} strokeWidth={1.8} />
    </span>
  );
}

export function Logo({
  compact = false,
  light = false,
  className,
}: {
  compact?: boolean;
  light?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark size={compact ? "sm" : "md"} />
      {!compact ? (
        <span className="leading-none">
          <span className={cn("block font-display text-[1.38rem] font-semibold tracking-tight", light ? "text-white" : "text-ink")}>
            Concentrados<span className="text-amber-500">GR</span>
          </span>
          <span className={cn("mt-1 block text-[10px] font-semibold uppercase tracking-[0.19em]", light ? "text-white/50" : "text-ink/40")}>
            Tienda &amp; inventario
          </span>
        </span>
      ) : null}
    </span>
  );
}

export function LoadingScreen({ label = "Preparando tu tienda…" }: { label?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-cream px-6 text-center">
      <LogoMark size="xl" />
      <div>
        <p className="font-display text-2xl font-semibold text-ink">ConcentradosGR</p>
        <p className="mt-1 text-sm text-ink/50">{label}</p>
      </div>
      <Loader2 className="h-5 w-5 animate-spin text-forest-700" aria-hidden />
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="max-w-2xl">
        {eyebrow ? (
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-forest-700/70">{eyebrow}</p>
        ) : null}
        <h1 className="font-display text-3xl font-semibold leading-[1.08] tracking-tight text-ink sm:text-[2.15rem]">{title}</h1>
        {description ? <p className="mt-2 text-sm leading-relaxed text-ink/55 sm:text-[15px]">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-3xl border border-dashed border-ink/10 bg-white/60 px-6 py-12 text-center", className)}>
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-50 text-forest-700">
        {icon ?? <Sprout className="h-6 w-6" aria-hidden />}
      </div>
      <h3 className="font-display text-xl font-semibold text-ink">{title}</h3>
      {description ? <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink/55">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "forest",
  href,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: "forest" | "amber" | "blue" | "red" | "neutral";
  href?: string;
  className?: string;
}) {
  const tones = {
    forest: "bg-forest-50 text-forest-700",
    amber: "bg-amber-50 text-amber-700",
    blue: "bg-sky-50 text-sky-700",
    red: "bg-red-50 text-red-700",
    neutral: "bg-stone-100 text-stone-600",
  };
  const content = (
    <div className={cn("group rounded-3xl border border-ink/[0.06] bg-white p-5 shadow-card transition", href && "hover:-translate-y-0.5 hover:shadow-soft", className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-semibold text-ink/50">{label}</p>
        {icon ? <span className={cn("flex h-9 w-9 items-center justify-center rounded-xl", tones[tone])}>{icon}</span> : null}
      </div>
      <p className="mt-3 font-display text-[1.65rem] font-semibold leading-none tracking-tight text-ink">{value}</p>
      {hint ? <p className="mt-2 text-xs leading-relaxed text-ink/45">{hint}</p> : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700/40">
      {content}
    </Link>
  ) : (
    content
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  size = "md",
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div className={cn("inline-flex rounded-2xl bg-ink/[0.045] p-1", className)} role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-xl font-semibold transition",
            size === "sm" ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-[13px]",
            value === option.value ? "bg-white text-forest-800 shadow-sm" : "text-ink/50 hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function BackLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "mb-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-white/70 px-3.5 text-sm font-semibold text-ink/60 shadow-sm ring-1 ring-ink/[0.06] transition hover:bg-white hover:text-ink",
        className,
      )}
    >
      <span aria-hidden>←</span>
      {children}
    </Link>
  );
}

export function LinkButton({
  href,
  children,
  variant = "primary",
  size = "md",
  className,
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "amber" | "secondary" | "ghost" | "outline";
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <Link href={href} className={buttonClasses({ variant, size, className })}>
      {children}
    </Link>
  );
}

export function MobileListCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-3xl border border-ink/[0.06] bg-white p-4 shadow-card", className)}>{children}</div>;
}
