import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "amber" | "secondary" | "ghost" | "danger" | "outline";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-forest-700 text-white shadow-[0_10px_24px_-12px_rgba(15,92,74,0.8)] hover:bg-forest-800 active:bg-forest-900",
  amber: "bg-amber-400 text-ink shadow-[0_10px_24px_-12px_rgba(223,143,30,0.9)] hover:bg-amber-300 active:bg-amber-500",
  secondary: "bg-white text-ink border border-ink/10 shadow-sm hover:bg-stone-50",
  outline: "bg-transparent text-forest-800 border border-forest-700/25 hover:bg-forest-50",
  ghost: "bg-transparent text-ink/70 hover:bg-ink/5 hover:text-ink",
  danger: "bg-danger text-white hover:bg-[#a43022]",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-11 px-4 text-sm rounded-xl gap-1.5",
  md: "h-12 px-5 text-sm rounded-2xl gap-2",
  lg: "h-14 px-6 text-base rounded-2xl gap-2.5",
  icon: "h-12 w-12 rounded-2xl justify-center",
};

export function buttonClasses(options: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
} = {}): string {
  const { variant = "primary", size = "md", fullWidth, className } = options;
  return cn(
    "inline-flex select-none items-center justify-center whitespace-nowrap font-semibold transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700/40 focus-visible:ring-offset-2",
    VARIANTS[variant],
    SIZES[size],
    fullWidth && "w-full",
    className,
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  loading,
  fullWidth,
  leftIcon,
  rightIcon,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={buttonClasses({ variant, size, fullWidth, className })}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  );
}
