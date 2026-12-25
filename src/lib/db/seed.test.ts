import { beforeEach, describe, expect, it } from "vitest";
import { db, TABLE_NAMES } from "@/lib/db/db";
import { seedDemoData } from "./seed";

describe("demo dataset", () => {
  beforeEach(async () => {
    await Promise.all(TABLE_NAMES.map((name) => db.table(name).clear()));
  });

  it("seeds a consistent store: dual stock matches lots and kardex, with sales, open order and cash", async () => {
    await seedDemoData();

    const products = await db.products.toArray();
    expect(products.length).toBeGreaterThanOrEqual(4);
    expect(await db.sales.count()).toBe(3);
    expect(await db.purchaseOrders.count()).toBe(2);
    expect(await db.cashSessions.where("status").equals("OPEN").count()).toBe(1);
    expect(await db.outbox.count()).toBe(0);

    for (const product of products) {
      const sealedLots = await db.sackLots
        .where("[productId+status]")
        .equals([product.id, "SEALED"])
        .toArray();
      expect(sealedLots.length).toBe(product.stockSacksClosed);
      const weight = sealedLots.reduce((sum, lot) => sum + lot.weightBase, 0);
      expect(weight).toBeCloseTo(product.stockClosedBase, 6);
      expect(product.stockBulkBase).toBeGreaterThanOrEqual(0);

      const movements = await db.kardexMovements.where("productId").equals(product.id).toArray();
      const last = movements.sort((a, b) => a.sequence - b.sequence).at(-1);
      expect(last).toBeDefined();
      expect(last?.balanceSacksClosed).toBe(product.stockSacksClosed);
      expect(last?.balanceClosedBase).toBeCloseTo(product.stockClosedBase, 6);
      expect(last?.balanceBulkBase).toBeCloseTo(product.stockBulkBase, 6);
      expect(last?.balanceTotalBase).toBeCloseTo(product.stockClosedBase + product.stockBulkBase, 6);
    }

    const openings = await db.kardexMovements.where("type").equals("APERTURA_BULTO").toArray();
    expect(openings.length).toBeGreaterThanOrEqual(1);
    expect(openings.every((movement) => movement.qtyBase === 0 && movement.sacksDelta === -1)).toBe(true);

    const sales = await db.sales.toArray();
    expect(sales.some((sale) => sale.creditCents > 0 && sale.customerName)).toBe(true);
    expect(sales.some((sale) => sale.changeCents > 0)).toBe(true);
    const saleItems = await db.saleItems.toArray();
    expect(saleItems.some((item) => item.presentationKind === "SACK")).toBe(true);
    expect(saleItems.some((item) => item.presentationKind === "BULK")).toBe(true);
  });
});
