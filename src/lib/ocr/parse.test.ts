import { describe, expect, it } from "vitest";
import { parseDateToInput, parseInvoiceText } from "./parse";

describe("OCR heuristic parser", () => {
  it("extracts header, dates, totals and common item lines from invoice text", () => {
    const text = `
      DISTRIBUIDORA AGROANDINA S.A.S.
      NIT 900.123.456-7
      Factura de venta No. FV-9001
      Fecha: 25/12/2026
      Vence: 24/01/2027
      Concentrado Engorde 40 kg 2 bultos x 112.000 224.000
      Maíz granel kg 50 125.000 6.250.000
      Subtotal $ 6.474.000
      Total a pagar $ 6.474.000
    `;
    const parsed = parseInvoiceText(text);
    expect(parsed.invoiceNumber).toBe("FV-9001");
    expect(parsed.invoiceDate).toBe("2026-12-25");
    expect(parsed.dueDate).toBe("2027-01-24");
    expect(parsed.totalCents).toBe(647_400_000);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({
      description: "Concentrado Engorde 40 kg",
      quantity: 2,
      unit: "bulto",
      lineTotalCents: 22_400_000,
    });
    expect(parsed.items[1]).toMatchObject({
      description: "Maíz granel kg",
      quantity: 50,
      unit: "kg",
      lineTotalCents: 625_000_000,
    });
  });

  it("normalizes Latin-American dates", () => {
    expect(parseDateToInput("1/2/2026")).toBe("2026-02-01");
    expect(parseDateToInput("2026-12-25")).toBe("2026-12-25");
    expect(parseDateToInput("31/02/2026")).toBeNull();
    expect(parseDateToInput("texto")).toBeNull();
  });
});
