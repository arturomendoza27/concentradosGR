/** Presentation helpers. Spanish (LatAm) is the UI language. */

let activeCurrency = "COP";
let activeLocale = "es-CO";

export function setActiveCurrency(currency: string, locale = "es-CO"): void {
  activeCurrency = currency || "COP";
  activeLocale = locale || "es-CO";
}

export function getActiveCurrency(): string {
  return activeCurrency;
}

export function formatMoney(
  cents: number | null | undefined,
  options: { decimals?: number; compact?: boolean; currency?: string } = {},
): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) return "—";
  const currency = options.currency ?? activeCurrency;
  const defaultDecimals = ["COP", "CLP", "PYG", "VND", "JPY"].includes(currency) ? 0 : 2;
  const decimals = options.decimals ?? defaultDecimals;
  try {
    return new Intl.NumberFormat(activeLocale, {
      style: "currency",
      currency,
      notation: options.compact ? "compact" : "standard",
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toLocaleString("es-CO", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }
}

export function formatMoneyWhole(cents: number | null | undefined): string {
  return formatMoney(cents, { decimals: 0 });
}

export function formatQty(value: number | null | undefined, maxDecimals = 3): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("es-CO", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(value);
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value.toLocaleString("es-CO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} %`;
}

export function formatDate(value: string | number | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(value: string | number | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("es-CO", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTime(value: string | number | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
}

export function toDateInputValue(value: string | Date = new Date()): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function todayRange(): { from: Date; to: Date } {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  return { from, to };
}

export function daysAgo(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

export function startOfMonth(): Date {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function waPhone(phone: string, defaultCountryCode = "57"): string {
  const digits = digitsOnly(phone);
  if (!digits) return "";
  if (digits.length <= 10) return `${defaultCountryCode}${digits}`;
  return digits;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

export function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n;]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return `\uFEFF${rows.map((row) => row.map(csvEscape).join(";")).join("\r\n")}`;
}

export function downloadCsv(filename: string, rows: Array<Array<string | number | null | undefined>>): void {
  downloadBlob(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }), filename);
}
