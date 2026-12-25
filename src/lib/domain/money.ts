/** Numeric helpers shared by the domain, reports and UI. */

export const BASE_EPSILON = 0.000001;

/** Round quantities in the base unit to six decimals. */
export function roundBase(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

export function roundMoney(value: number): number {
  return Math.round(value + Number.EPSILON);
}

/**
 * Price from a markup on cost.
 * The business defines "margen" as markup over acquisition cost: price = cost * (1 + pct / 100).
 */
export function priceFromMarkup(costBaseCents: number, factor: number, markupPercent: number): number {
  return roundMoney(costBaseCents * factor * (1 + markupPercent / 100));
}

/** Gross margin over the final sale price (%). */
export function grossMarginPercent(saleCents: number, costCents: number): number | null {
  if (!saleCents) return null;
  return ((saleCents - costCents) / saleCents) * 100;
}

/** Markup on cost (%), the inverse of priceFromMarkup. */
export function markupFromPrices(saleCents: number, costCents: number): number | null {
  if (!costCents) return null;
  return ((saleCents - costCents) / costCents) * 100;
}

export function presentationCostCents(costBaseCents: number, factor: number): number {
  return costBaseCents * factor;
}

/**
 * Parse a human-formatted amount ("125.000,50", "125000.50", "$ 3.500") into cents.
 * Supports both Latin-American and US formats. Returns null for empty/invalid values.
 */
export function parseMoneyToCents(raw: string): number | null {
  if (!raw) return null;
  let value = raw.replace(/[^\d.,-]/g, "").trim();
  if (!value) return null;
  const negative = value.startsWith("-");
  value = value.replace(/-/g, "");
  const lastComma = value.lastIndexOf(",");
  const lastDot = value.lastIndexOf(".");

  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      value = value.replace(/\./g, "").replace(",", ".");
    } else {
      value = value.replace(/,/g, "");
    }
  } else if (lastComma >= 0) {
    const decimals = value.length - lastComma - 1;
    if (decimals === 3 && value.replace(/,/g, "").length > 3) {
      value = value.replace(/,/g, "");
    } else {
      value = value.replace(",", ".");
    }
  } else if (lastDot >= 0) {
    const decimals = value.length - lastDot - 1;
    if (decimals === 3 && value.replace(/\./g, "").length > 3) {
      value = value.replace(/\./g, "");
    }
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return roundMoney((negative ? -1 : 1) * parsed * 100);
}

export function parseNumber(raw: string): number | null {
  if (!raw) return null;
  const cents = parseMoneyToCents(raw);
  return cents === null ? null : cents / 100;
}
