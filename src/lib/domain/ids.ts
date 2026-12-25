/** Identifier, timestamp and sequence helpers. */

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function toIso(value?: string | number | Date | null): string {
  if (!value) return new Date().toISOString();
  return new Date(value).toISOString();
}

export function addDaysIso(value: string | number | Date, days: number): string {
  const date = new Date(value);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

/** Convert a date input (yyyy-mm-dd) to an ISO timestamp at local noon to avoid TZ drift. */
export function dateInputToIso(value?: string | null): string | null {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day, 12, 0, 0).toISOString();
}

export function padSequence(value: number, width = 6): string {
  return String(value).padStart(width, "0");
}

export function documentNumber(prefix: string, sequence: number, width = 6): string {
  return `${prefix}-${padSequence(sequence, width)}`;
}
