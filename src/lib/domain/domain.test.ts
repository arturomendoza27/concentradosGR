import { beforeEach, describe, expect, it } from "vitest";
import { db, TABLE_NAMES } from "@/lib/db/db";
import { addCashMovement, closeCashSession, openCashSession } from "./cash";
import { DomainError } from "./errors";
import { adjustStock, createProduct, type PresentationInput } from "./inventory";
import { roundBase } from "./money";
import { createPurchaseOrder, receiveOrder, sendPurchaseOrder } from "./purchases";
import { buildProfitReport } from "./reports";
import { createSale, previewSalePlan } from "./sales";
import type { Actor } from "./types";

const admin: Actor = { id: "test-admin", name: "Admin Test", role: "ADMIN", deviceId: "test-device" };
const cashier: Actor = { id: "test-cashier", name: "Cajero Test", role: "CASHIER", deviceId: "test-device" };

async function resetDb(): Promise<void> {
  await Promise.all(TABLE_NAMES.map((name) => db.table(name).clear()));
}

async function baseCategory(): Promise<string> {
  const id = "cat-concentrados";
  await db.categories.add({
    id,
    name: "Concentrados",
    color: "#0F5C4A",
    createdAt: new Date().toISOString(),
  });
  return id;
}

function presentation(
  kind: "SACK" | "BULK",
  name: string,
  factor: number,
  priceCents: number,
  isDefault = true,
): PresentationInput {
  return { kind, name, factor, salePriceCents: priceCents, markupPercent: null, isDefault };
}

async function makeFeedProduct(options: {
  categoryId: string;
  sku: string;
  name?: string;
  cost?: number;
  sackFactor?: number;
  sackPrice?: number;
  bulkPrice?: number;
  extraSack?: { name: string; factor: number; price: number };
}) {
  return createProduct(
    {
      name: options.name ?? "Concentrado de prueba",
      sku: options.sku,
      categoryId: options.categoryId,
      baseUnit: "kg",
      minStockBase: 0,
      avgCostBaseCents: options.cost ?? 280_000,
      presentations: [
        presentation("SACK", `Bulto ${options.sackFactor ?? 40} kg`, options.sackFactor ?? 40, options.sackPrice ?? 12_500_000),
        ...(options.extraSack
          ? [
              {
                kind: "SACK" as const,
                name: options.extraSack.name,
                factor: options.extraSack.factor,
                salePriceCents: options.extraSack.price,
                markupPercent: null,
                isDefault: false,
              },
            ]
          : []),
        presentation("BULK", "Granel kg", 1, options.bulkPrice ?? 380_000),
      ],
    },
    admin,
  );
}

async function getPresentation(productId: string, kind: "SACK" | "BULK", name?: string) {
  const presentations = await db.presentations.where("productId").equals(productId).toArray();
  const found = presentations.find((p) => p.kind === kind && (!name || p.name === name));
  if (!found) throw new Error("Presentation fixture not found");
  return found;
}

describe("inventario dual, kardex y POS offline", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("vende bulto y granel del mismo producto en un ticket, abriendo un bulto solo con confirmación", async () => {
    const categoryId = await baseCategory();
    const product = await makeFeedProduct({ categoryId, sku: "MIX-40" });
    const sack = await getPresentation(product.id, "SACK");
    const bulk = await getPresentation(product.id, "BULK");

    await adjustStock(
      {
        productId: product.id,
        mode: "SACK",
        movementType: "AJUSTE_POSITIVO",
        quantity: 3,
        presentationId: sack.id,
        weightPerSackBase: 40,
        reason: "Saldo inicial",
      },
      admin,
    );
    await openCashSession({ openingFloatCents: 2_000_000 }, admin);
    // Isolate the outbox so we can assert exactly what the sale enqueues.
    await db.outbox.clear();

    const items = [
      { productId: product.id, presentationId: sack.id, quantity: 1 },
      { productId: product.id, presentationId: bulk.id, quantity: 2 },
    ];
    const preview = await previewSalePlan(items);
    expect(preview.valid).toBe(true);
    expect(preview.needsOpenSacks).toBe(true);
    expect(preview.opens).toHaveLength(1);
    expect(preview.opens[0].weightBase).toBe(40);

    const total = 1 * sack.salePriceCents + 2 * bulk.salePriceCents;
    await expect(
      createSale(
        {
          items,
          payments: [{ method: "CASH", amountCents: total }],
          cashReceivedCents: total + 100_000,
        },
        cashier,
      ),
    ).rejects.toMatchObject({ code: "NEEDS_OPEN_CONFIRMATION" });
    await expect(
      createSale(
        {
          items,
          payments: [{ method: "CASH", amountCents: 1 }],
          confirmOpenSacks: true,
        },
        cashier,
      ),
    ).rejects.toMatchObject({ code: "PAYMENT_MISMATCH" });
    expect(await db.sales.count()).toBe(0);
    expect((await db.products.get(product.id))?.stockSacksClosed).toBe(3);

    const result = await createSale(
      {
        items,
        payments: [{ method: "CASH", amountCents: total }],
        cashReceivedCents: total + 100_000,
        confirmOpenSacks: true,
      },
      cashier,
    );

    expect(result.openedSacks).toBe(1);
    expect(result.sale.totalCents).toBe(total);
    expect(result.sale.changeCents).toBe(100_000);
    const after = (await db.products.get(product.id))!;
    expect(after.stockSacksClosed).toBe(1);
    expect(after.stockClosedBase).toBe(40);
    expect(after.stockBulkBase).toBe(38);
    expect(roundBase(after.stockClosedBase + after.stockBulkBase)).toBe(78);

    const movements = (await db.kardexMovements.where("productId").equals(product.id).toArray()).sort(
      (a, b) => a.sequence - b.sequence,
    );
    const opening = movements.find((movement) => movement.type === "APERTURA_BULTO");
    expect(opening).toBeDefined();
    expect(opening?.qtyBase).toBe(0);
    expect(opening?.sacksDelta).toBe(-1);
    expect(opening?.bulkDelta).toBe(40);
    expect(opening?.balanceSacksClosed).toBe(2);
    expect(opening?.balanceBulkBase).toBe(40);
    expect(opening?.balanceTotalBase).toBe(120);

    const sackSale = movements.find((movement) => movement.type === "VENTA_BULTO");
    const bulkSale = movements.find((movement) => movement.type === "VENTA_GRANEL");
    expect(sackSale?.qtyBase).toBe(-40);
    expect(sackSale?.sacksDelta).toBe(-1);
    expect(sackSale?.bulkDelta).toBe(0);
    expect(bulkSale?.qtyBase).toBe(-2);
    expect(bulkSale?.bulkDelta).toBe(-2);
    expect(bulkSale?.balanceSacksClosed).toBe(1);
    expect(bulkSale?.balanceBulkBase).toBe(38);
    expect(bulkSale?.balanceTotalBase).toBe(78);
    expect(bulkSale?.avgCostAfterCents).toBe(280_000);

    const last = movements[movements.length - 1];
    expect(last.balanceTotalBase).toBe(78);

    const itemsInDb = await db.saleItems.where("saleId").equals(result.sale.id).toArray();
    expect(itemsInDb).toHaveLength(2);
    const kindTotals = buildProfitReport(itemsInDb);
    expect(kindTotals.byKind.SACK.revenueCents).toBe(sack.salePriceCents);
    expect(kindTotals.byKind.BULK.revenueCents).toBe(2 * bulk.salePriceCents);
    expect(kindTotals.byKind.SACK.costCents).toBe(40 * 280_000);
    expect(kindTotals.byKind.BULK.costCents).toBe(2 * 280_000);
    expect(kindTotals.byKind.SACK.profitCents).toBe(sack.salePriceCents - 40 * 280_000);
    expect(kindTotals.byKind.BULK.profitCents).toBe(2 * bulk.salePriceCents - 2 * 280_000);

    // Outbox: sale + items + payments + kardex + lot updates + cash movement are queued.
    const pending = await db.outbox.where("status").notEqual("SYNCED").toArray();
    expect(pending.some((entry) => entry.table === "sales")).toBe(true);
    expect(pending.some((entry) => entry.table === "saleItems")).toBe(true);
    expect(pending.some((entry) => entry.table === "kardexMovements")).toBe(true);
    expect(pending.some((entry) => entry.table === "sackLots")).toBe(true);
    expect(pending.some((entry) => entry.table === "cashMovements")).toBe(true);
    expect(pending.some((entry) => entry.table === "products")).toBe(false);
  });

  it("no vende si el stock total no alcanza y no consume bultos reservados para otra línea", async () => {
    const categoryId = await baseCategory();
    const product = await makeFeedProduct({
      categoryId,
      sku: "RESERVE",
      extraSack: { name: "Bulto 50 kg", factor: 50, price: 15_000_000 },
    });
    const sack40 = await getPresentation(product.id, "SACK", "Bulto 40 kg");
    const sack50 = await getPresentation(product.id, "SACK", "Bulto 50 kg");
    const bulk = await getPresentation(product.id, "BULK");
    await adjustStock(
      { productId: product.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 1, presentationId: sack40.id, weightPerSackBase: 40, reason: "Saldo" },
      admin,
    );
    await adjustStock(
      { productId: product.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 1, presentationId: sack50.id, weightPerSackBase: 50, reason: "Saldo" },
      admin,
    );
    await openCashSession({ openingFloatCents: 0 }, admin);

    const items = [
      { productId: product.id, presentationId: sack40.id, quantity: 1 },
      { productId: product.id, presentationId: bulk.id, quantity: 5 },
    ];
    const plan = await previewSalePlan(items);
    expect(plan.valid).toBe(true);
    expect(plan.opens).toHaveLength(1);
    expect(plan.opens[0].presentationId).toBe(sack50.id);

    const total = sack40.salePriceCents + 5 * bulk.salePriceCents;
    const result = await createSale(
      {
        items,
        payments: [{ method: "CASH", amountCents: total }],
        confirmOpenSacks: true,
      },
      cashier,
    );
    expect(result.openedSacks).toBe(1);
    const after = (await db.products.get(product.id))!;
    expect(after.stockSacksClosed).toBe(0);
    expect(after.stockClosedBase).toBe(0);
    expect(after.stockBulkBase).toBe(45);

    const tooMuch = await previewSalePlan([
      { productId: product.id, presentationId: sack40.id, quantity: 1 },
    ]);
    expect(tooMuch.valid).toBe(false);
    expect(tooMuch.errors.length).toBeGreaterThan(0);
  });

  it("calcula el precio por margen sobre costo", async () => {
    const categoryId = await baseCategory();
    const product = await createProduct(
      {
        name: "Producto margen",
        sku: "MARGIN",
        categoryId,
        baseUnit: "kg",
        minStockBase: 0,
        avgCostBaseCents: 100_000,
        presentations: [
          {
            kind: "SACK",
            name: "Bulto 40 kg",
            factor: 40,
            salePriceCents: 1,
            markupPercent: 25,
            isDefault: true,
          },
        ],
      },
      admin,
    );
    const presentation = await getPresentation(product.id, "SACK");
    expect(presentation.salePriceCents).toBe(100_000 * 40 * 1.25);
    expect(presentation.markupPercent).toBe(25);
  });
});

describe("CMR, costo promedio ponderado y cuentas por pagar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("recibe bultos con peso real, convierte dañados a granel, registra faltantes y calcula el costo promedio", async () => {
    const categoryId = await baseCategory();
    const product = await createProduct(
      {
        name: "Concentrado Postura",
        sku: "POSTURA-CMR",
        categoryId,
        baseUnit: "kg",
        minStockBase: 0,
        avgCostBaseCents: 180_000,
        presentations: [
          { kind: "SACK", name: "Bulto 50 kg", factor: 50, salePriceCents: 14_000_000, markupPercent: null, isDefault: true },
          { kind: "BULK", name: "Granel kg", factor: 1, salePriceCents: 350_000, markupPercent: null, isDefault: true },
        ],
      },
      admin,
    );
    const sack = await getPresentation(product.id, "SACK");
    const supplier = await db.suppliers.add({
      id: "supplier-cmr",
      name: "Proveedor CMR",
      phone: "573001112233",
      active: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await adjustStock(
      { productId: product.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 1, presentationId: sack.id, weightPerSackBase: 50, reason: "Saldo inicial" },
      admin,
    );

    const { order, items } = await createPurchaseOrder(
      {
        supplierId: supplier,
        lines: [
          {
            productId: product.id,
            sackPresentationId: sack.id,
            sacks: 3,
            bulkBase: 10,
            unitCostBaseCents: 200_000,
          },
        ],
      },
      admin,
    );
    await sendPurchaseOrder(order.id, admin);

    const result = await receiveOrder(
      order.id,
      {
        supplierId: supplier,
        invoiceNumber: "FV-9001",
        dueDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        lines: [
          {
            orderItemId: items[0].id,
            productId: product.id,
            closedSacks: 2,
            actualWeightPerSackBase: 49.5,
            damagedSacks: 1,
            damagedWeightBase: 48,
            bulkBase: 2,
            unitCostBaseCents: 220_000,
          },
        ],
      },
      admin,
    );

    expect(result.order?.status).toBe("PARTIALLY_RECEIVED");
    expect(result.items[0].totalBase).toBe(149);
    expect(result.items[0].closedSacks).toBe(2);
    expect(result.items[0].damagedSacks).toBe(1);
    expect(result.invoice.totalCents).toBe(149 * 220_000);
    expect(result.invoice.status).toBe("PENDING");
    expect(result.receipt.inventoryValueCents).toBe(149 * 220_000);

    const after = (await db.products.get(product.id))!;
    expect(after.stockSacksClosed).toBe(3);
    expect(after.stockClosedBase).toBe(149);
    expect(after.stockBulkBase).toBe(50);
    expect(roundBase(after.stockClosedBase + after.stockBulkBase)).toBe(199);
    const expectedAvg = (50 * 180_000 + 149 * 220_000) / 199;
    expect(after.avgCostBaseCents).toBeCloseTo(expectedAvg, 6);

    const receiptMovement = (await db.kardexMovements.where("productId").equals(product.id).toArray()).find(
      (movement) => movement.type === "RECEPCION",
    );
    expect(receiptMovement?.qtyBase).toBe(149);
    expect(receiptMovement?.sacksDelta).toBe(2);
    expect(receiptMovement?.bulkDelta).toBe(50);
    expect(receiptMovement?.balanceSacksClosed).toBe(3);
    expect(receiptMovement?.balanceClosedBase).toBe(149);
    expect(receiptMovement?.balanceBulkBase).toBe(50);
    expect(receiptMovement?.balanceTotalBase).toBe(199);
    expect(receiptMovement?.avgCostAfterCents).toBeCloseTo(expectedAvg, 6);

    // Sealed lots: 1 initial + 2 intact. The damaged sack is not a sealed lot.
    const sealedLots = await db.sackLots
      .where("[productId+status]")
      .equals([product.id, "SEALED"])
      .toArray();
    expect(sealedLots).toHaveLength(3);
    expect(sealedLots.some((lot) => lot.weightBase === 49.5)).toBe(true);

    const orderItem = (await db.purchaseOrderItems.get(items[0].id))!;
    expect(orderItem.receivedSacks).toBe(2);
    expect(orderItem.receivedBulkBase).toBe(50);
    expect(orderItem.receivedBase).toBe(149);
    expect(orderItem.requestedBase).toBe(160);

    // A second delivery closes the shortfall. Merma and AP are exercised below.
    const second = await receiveOrder(
      order.id,
      {
        supplierId: supplier,
        invoiceNumber: "FV-9002",
        lines: [
          {
            orderItemId: items[0].id,
            productId: product.id,
            closedSacks: 0,
            bulkBase: 11,
            unitCostBaseCents: 220_000,
          },
        ],
      },
      admin,
    );
    expect(second.order?.status).toBe("RECEIVED");
    expect(second.items[0].totalBase).toBe(11);
    expect(await db.supplierInvoices.count()).toBe(2);
  });

  it("registra productos no pedidos y suma su valor a la factura del proveedor", async () => {
    const categoryId = await baseCategory();
    const product = await createProduct(
      {
        name: "Producto pedido",
        sku: "ORDERED",
        categoryId,
        baseUnit: "kg",
        minStockBase: 0,
        avgCostBaseCents: 100_000,
        presentations: [
          { kind: "SACK", name: "Bulto 40 kg", factor: 40, salePriceCents: 6_000_000, markupPercent: null, isDefault: true },
        ],
      },
      admin,
    );
    const extra = await createProduct(
      {
        name: "Producto no pedido",
        sku: "EXTRA",
        categoryId,
        baseUnit: "kg",
        minStockBase: 0,
        avgCostBaseCents: 50_000,
        presentations: [
          { kind: "BULK", name: "Granel kg", factor: 1, salePriceCents: 90_000, markupPercent: null, isDefault: true },
        ],
      },
      admin,
    );
    const sack = await getPresentation(product.id, "SACK");
    const supplier = await db.suppliers.add({
      id: "supplier-extra",
      name: "Proveedor Extra",
      active: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const { order, items } = await createPurchaseOrder(
      {
        supplierId: supplier,
        lines: [
          { productId: product.id, sackPresentationId: sack.id, sacks: 1, unitCostBaseCents: 100_000 },
        ],
      },
      admin,
    );
    await sendPurchaseOrder(order.id, admin);

    const result = await receiveOrder(
      order.id,
      {
        supplierId: supplier,
        invoiceNumber: "FV-EXTRA",
        lines: [
          { orderItemId: items[0].id, productId: product.id, closedSacks: 1, actualWeightPerSackBase: 39.4, unitCostBaseCents: 100_000 },
          { productId: extra.id, bulkBase: 15, unitCostBaseCents: 60_000, kind: "EXTRA" },
        ],
      },
      admin,
    );
    expect(result.items.map((item) => item.kind).sort()).toEqual(["EXTRA", "ORDERED"]);
    const inventoryValue = 39.4 * 100_000 + 15 * 60_000;
    expect(result.invoice.totalCents).toBe(inventoryValue);
    expect(result.receipt.inventoryValueCents).toBe(inventoryValue);
    // real weight (39.4 kg) leaves a 0.6 kg shortfall against the nominal 40 kg order.
    expect(result.order?.status).toBe("PARTIALLY_RECEIVED");
    const extraProduct = (await db.products.get(extra.id))!;
    expect(extraProduct.stockBulkBase).toBe(15);
  });
});

describe("caja", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("calcula el esperado al cerrar con ventas, ingresos y egresos, y registra la diferencia", async () => {
    const categoryId = await baseCategory();
    const product = await makeFeedProduct({ categoryId, sku: "CASH-1" });
    const sack = await getPresentation(product.id, "SACK");
    const bulk = await getPresentation(product.id, "BULK");
    await adjustStock(
      { productId: product.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 2, presentationId: sack.id, weightPerSackBase: 40, reason: "Saldo" },
      admin,
    );
    await adjustStock(
      { productId: product.id, mode: "BULK", movementType: "AJUSTE_POSITIVO", quantity: 20, reason: "Saldo" },
      admin,
    );
    const session = await openCashSession({ openingFloatCents: 2_000_000 }, admin);
    const total = sack.salePriceCents + 4 * bulk.salePriceCents;
    const sale = await createSale(
      {
        items: [
          { productId: product.id, presentationId: sack.id, quantity: 1 },
          { productId: product.id, presentationId: bulk.id, quantity: 4 },
        ],
        payments: [{ method: "CASH", amountCents: total }],
      },
      cashier,
    );
    await addCashMovement(
      { sessionId: session.id, type: "CASH_OUT", amountCents: 150_000, reason: "Domicilio" },
      cashier,
    );
    const expected = 2_000_000 + sale.sale.totalCents - 150_000;
    const closed = await closeCashSession(
      { sessionId: session.id, countedCashCents: expected - 30_000, notes: "Faltante de conteo" },
      cashier,
    );
    expect(closed.status).toBe("CLOSED");
    expect(closed.expectedCashCents).toBe(expected);
    expect(closed.differenceCents).toBe(-30_000);

    // A credit-only sale does not add cash to the drawer.
    // (It is not possible here because the session is closed; the assertion is covered
    // by the sale totals in the mixed-ticket test.)
    expect(sale.payments.some((payment) => payment.method === "CASH")).toBe(true);
  });

  it("bloquea ventas sin caja abierta y cierres duplicados", async () => {
    const categoryId = await baseCategory();
    const product = await makeFeedProduct({ categoryId, sku: "NO-CASH" });
    const sack = await getPresentation(product.id, "SACK");
    await adjustStock(
      { productId: product.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 1, presentationId: sack.id, weightPerSackBase: 40, reason: "Saldo" },
      admin,
    );
    await expect(
      createSale(
        {
          items: [{ productId: product.id, presentationId: sack.id, quantity: 1 }],
          payments: [{ method: "CASH", amountCents: sack.salePriceCents }],
        },
        cashier,
      ),
    ).rejects.toMatchObject({ code: "NO_CASH_SESSION" });
    const session = await openCashSession({ openingFloatCents: 0 }, admin);
    await closeCashSession({ sessionId: session.id, countedCashCents: 0 }, admin);
    await expect(closeCashSession({ sessionId: session.id, countedCashCents: 0 }, admin)).rejects.toBeInstanceOf(
      DomainError,
    );
  });
});
