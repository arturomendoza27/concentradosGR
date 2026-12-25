import { parseMoneyToCents, parseNumber } from "@/lib/domain/money";
import type { OcrExtraction, OcrExtractionItem } from "./types";

const SKIP_WORDS =
  /^(total|subtotal|iva|impuesto|descuento|base|efectivo|cambio|recibido|factura|fecha|nit|tel[eé]fono|direcci[oó]n|cliente|proveedor|vendedor|cantidad|precio|valor|referencia|autorizaci[oó]n|resoluci[oó]n|dian|cufe|qr|www|correo|email|gracias|cajero|se[ñn]or|p[aá]guese|vencimiento|orden de compra|remisi[oó]n)/i;

/** Convert 1/2/2026, 2026-01-02 or 02-01-2026 into yyyy-mm-dd. */
function validDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function parseDateToInput(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  let match = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return validDate(year, month, day) ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : null;
  }
  match = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (match) {
    let year = match[3];
    if (year.length === 2) year = `20${year}`;
    let day = Number(match[1]);
    let month = Number(match[2]);
    if (day > 12 && month <= 12) {
      // dd/mm/yyyy already
    } else if (month > 12 && day <= 12) {
      const swap = day;
      day = month;
      month = swap;
    }
    if (!validDate(Number(year), month, day)) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return null;
}

function findDate(text: string, labels: string[]): string | null {
  for (const label of labels) {
    const regex = new RegExp(`${label}\\s*[:#-]?\\s*(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2})`, "i");
    const match = text.match(regex);
    if (match) {
      const parsed = parseDateToInput(match[1]);
      if (parsed) return parsed;
    }
  }
  return null;
}

function inferUnit(description: string): string | null {
  if (/\b(bulto|bultos|saco|sacos)\b/i.test(description)) return "bulto";
  if (/\b(kg|kilo|kilos|kilogramo|kilogramos)\b/i.test(description)) return "kg";
  if (/\b(lb|libras?|lib)\b/i.test(description)) return "lb";
  if (/\b(unidad|unidades|und|u\/d)\b/i.test(description)) return "unidad";
  return null;
}

function parseItemLine(rawLine: string): OcrExtractionItem | null {
  const line = rawLine.replace(/\s+/g, " ").trim();
  if (line.length < 4) return null;
  if (SKIP_WORDS.test(line)) return null;
  if (/^[\d.,$%\-–—:]+$/.test(line)) return null;

  // "Concentrado 2 bultos x 125.000 250.000" / "2 x 3.500 7.000" / "50 kg x 2.500 125.000"
  let match = line.match(
    /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(?:([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+\s*))?(?:x|×|@)\s*\$?\s*([\d.,]+)\s+\$?\s*([\d.,]+)\s*$/i,
  );
  if (match) {
    const quantity = parseNumber(match[2]);
    const unitPriceCents = parseMoneyToCents(match[4]);
    const lineTotalCents = parseMoneyToCents(match[5]);
    if (quantity !== null && quantity > 0 && unitPriceCents !== null && lineTotalCents !== null && lineTotalCents > 0) {
      const description = match[1].trim();
      const unit = inferUnit(`${match[3] ?? ""} ${description}`);
      return {
        description,
        quantity,
        unit,
        unitPriceCents,
        lineTotalCents,
      };
    }
  }

  // "Concentrado engorde 2 125.000 250.000"
  match = line.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s+\$?\s*([\d.,]+)\s+\$?\s*([\d.,]+)\s*$/);
  if (match) {
    const quantity = parseNumber(match[2]);
    const unitPriceCents = parseMoneyToCents(match[3]);
    const lineTotalCents = parseMoneyToCents(match[4]);
    if (
      quantity !== null &&
      quantity > 0 &&
      quantity <= 100000 &&
      unitPriceCents !== null &&
      lineTotalCents !== null &&
      lineTotalCents > 0
    ) {
      const description = match[1].trim();
      return {
        description,
        quantity,
        unit: inferUnit(description),
        unitPriceCents,
        lineTotalCents,
      };
    }
  }

  // Description + one amount (fallback; quantity is fixed during review).
  match = line.match(/^(.+?)\s+\$?\s*([\d.,]+)\s*$/);
  if (match) {
    const description = match[1].trim();
    const lineTotalCents = parseMoneyToCents(match[2]);
    if (description.length >= 3 && /\p{L}/u.test(description) && lineTotalCents !== null && lineTotalCents > 0) {
      return {
        description,
        quantity: 1,
        unit: inferUnit(description),
        unitPriceCents: lineTotalCents,
        lineTotalCents,
      };
    }
  }
  return null;
}

/**
 * Heuristic OCR text parser used as an offline/fallback path.
 * Its output is always reviewed by a human before it touches inventory or accounts payable.
 */
export function parseInvoiceText(text: string): OcrExtraction {
  const normalized = text.replace(/\r/g, "");
  const lines = normalized
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const supplierMatch = normalized.match(/(?:proveedor|raz[oó]n social|vendedor)\s*[:\-]\s*(.+)/i);
  const invoiceMatch = normalized.match(
    /(?:factura(?:\s+de\s+venta)?|recibo|comprobante)\s*(?:n[°º.]?|no\.?|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,})/i,
  );
  const totalCandidates: number[] = [];
  const totalRegex = /\btotal(?:\s+a\s+pagar|\s+factura|\s+general)?\b\s*[:$]?\s*([\d.,]+)/gi;
  for (const match of normalized.matchAll(totalRegex)) {
    const parsed = parseMoneyToCents(match[1]);
    if (parsed !== null && parsed > 0) totalCandidates.push(parsed);
  }

  const items: OcrExtractionItem[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const item = parseItemLine(line);
    if (!item) continue;
    const key = `${item.description}|${item.lineTotalCents}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= 40) break;
  }

  const fallbackDate = findDate(normalized, ["fecha(?:\\s+de\\s+emisi[oó]n)?", "fecha"]);
  const dueDate = findDate(normalized, ["vence(?:miento)?", "fecha\\s+de\\s+pago"]);
  const invoiceDate = fallbackDate;

  return {
    supplierName: supplierMatch?.[1]?.trim().slice(0, 120) ?? null,
    invoiceNumber: invoiceMatch?.[1]?.trim().slice(0, 40) ?? null,
    invoiceDate,
    dueDate,
    totalCents: totalCandidates.length > 0 ? totalCandidates[totalCandidates.length - 1] : null,
    items,
  };
}
