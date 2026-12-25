import { db, TABLE_NAMES } from "@/lib/db/db";
import { openCashSession } from "@/lib/domain/cash";
import { addDaysIso } from "@/lib/domain/ids";
import { adjustStock, createProduct, type PresentationInput } from "@/lib/domain/inventory";
import { createSupplier, getMetaValue, setMetaValue } from "@/lib/domain/meta";
import { markupFromPrices } from "@/lib/domain/money";
import { createPurchaseOrder, sendPurchaseOrder } from "@/lib/domain/purchases";
import { createSale } from "@/lib/domain/sales";
import type { Actor, PresentationKind } from "@/lib/domain/types";

const SEED_VERSION = 3;

const seedActor: Actor = {
  id: "seed",
  name: "Datos de demostración",
  role: "ADMIN",
  deviceId: "seed-device",
};

let seedPromise: Promise<void> | null = null;

function markup(priceCents: number, costBaseCents: number, factor: number): number {
  return markupFromPrices(priceCents, costBaseCents * factor) ?? 0;
}

function pres(
  name: string,
  kind: PresentationKind,
  factor: number,
  priceCents: number,
  costBaseCents: number,
  isDefault: boolean,
  sortOrder: number,
): PresentationInput {
  return {
    kind,
    name,
    factor,
    salePriceCents: priceCents,
    markupPercent: markup(priceCents, costBaseCents, factor),
    isDefault,
    sortOrder,
  };
}

function hasSupabaseEnv(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/**
 * Demo data is opt-out for local use, but automatically skipped when Supabase is
 * configured unless explicitly enabled. This prevents sample products/categories
 * from mixing with a real store's backend on first sync.
 */
export function isDemoSeedEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_DEMO_DATA;
  if (flag === "true") return true;
  if (flag === "false") return false;
  return !hasSupabaseEnv();
}

/** Load the demo dataset only if the local database is empty. */
export async function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    if (!isDemoSeedEnabled()) {
      // With Supabase, categories arrive through the initial sync; creating local
      // categories with random IDs would produce duplicates on the server.
      if (!hasSupabaseEnv()) await ensureBaseData();
      return;
    }
    const version = await getMetaValue<number>("seedVersion", 0);
    if (version >= SEED_VERSION) return;
    const productCount = await db.products.count();
    if (productCount > 0) {
      await setMetaValue("seedVersion", SEED_VERSION);
      return;
    }
    await seedDemoData();
    await setMetaValue("seedVersion", SEED_VERSION);
  })();
  try {
    await seedPromise;
  } catch (error) {
    seedPromise = null;
    throw error;
  }
}

async function ensureBaseData(): Promise<void> {
  if ((await db.categories.count()) > 0) return;
  const now = new Date().toISOString();
  await db.categories.bulkAdd([
    { id: crypto.randomUUID(), name: "Concentrados", color: "#0F5C4A", createdAt: now },
    { id: crypto.randomUUID(), name: "Insumos agrícolas", color: "#8A6A2F", createdAt: now },
    { id: crypto.randomUUID(), name: "Aves", color: "#B56B12", createdAt: now },
    { id: crypto.randomUUID(), name: "Varios", color: "#245C8A", createdAt: now },
  ]);
}

async function categoryId(name: string): Promise<string> {
  const category = await db.categories.where("name").equals(name).first();
  if (!category) throw new Error(`Categoría demo no encontrada: ${name}`);
  return category.id;
}

export async function seedDemoData(): Promise<void> {
  await ensureBaseData();
  const now = new Date();
  const nowIso = now.toISOString();
  const supplierA = await createSupplier(
    {
      name: "Distribuidora AgroAndina S.A.S.",
      contactName: "Marta Ríos",
      phone: "573001234567",
      email: "ventas@agroandina.co",
      address: "Zona Industrial, bodega 12",
    },
    seedActor,
  );
  const supplierB = await createSupplier(
    {
      name: "Molinos del Valle",
      contactName: "Jorge Salazar",
      phone: "573105557788",
      email: "pedidos@molinosdelvalle.co",
    },
    seedActor,
  );

  const engorde = await createProduct(
    {
      name: "Concentrado Engorde 40 kg",
      sku: "CONC-ENG-40",
      barcode: "7701001000401",
      categoryId: await categoryId("Concentrados"),
      location: "Bodega A · Estiba 1",
      baseUnit: "kg",
      minStockBase: 240,
      avgCostBaseCents: 280_000,
      presentations: [
        pres("Bulto 40 kg", "SACK", 40, 12_500_000, 280_000, true, 0),
        pres("Granel kg", "BULK", 1, 380_000, 280_000, true, 1),
        pres("Granel libra", "BULK", 0.45359237, 190_000, 280_000, false, 2),
      ],
    },
    seedActor,
  );

  const postura = await createProduct(
    {
      name: "Concentrado Postura 50 kg",
      sku: "CONC-POS-50",
      barcode: "7701001000508",
      categoryId: await categoryId("Concentrados"),
      location: "Bodega A · Estiba 2",
      baseUnit: "kg",
      minStockBase: 350,
      avgCostBaseCents: 265_000,
      presentations: [
        pres("Bulto 50 kg", "SACK", 50, 14_500_000, 265_000, true, 0),
        pres("Granel kg", "BULK", 1, 350_000, 265_000, true, 1),
      ],
    },
    seedActor,
  );

  const maize = await createProduct(
    {
      name: "Maíz amarillo 50 kg",
      sku: "MAIZ-50",
      barcode: "7701001000515",
      categoryId: await categoryId("Insumos agrícolas"),
      location: "Bodega B · Estiba 1",
      baseUnit: "kg",
      minStockBase: 600,
      avgCostBaseCents: 185_000,
      presentations: [
        pres("Bulto 50 kg", "SACK", 50, 10_500_000, 185_000, true, 0),
        pres("Granel kg", "BULK", 1, 230_000, 185_000, true, 1),
      ],
    },
    seedActor,
  );

  const salvado = await createProduct(
    {
      name: "Salvado de trigo 40 kg",
      sku: "SALV-40",
      barcode: "7701001000418",
      categoryId: await categoryId("Insumos agrícolas"),
      location: "Bodega B · Estiba 2",
      baseUnit: "kg",
      minStockBase: 250,
      avgCostBaseCents: 125_000,
      presentations: [
        pres("Bulto 40 kg", "SACK", 40, 5_200_000, 125_000, true, 0),
        pres("Granel kg", "BULK", 1, 160_000, 125_000, true, 1),
      ],
    },
    seedActor,
  );

  const tool = await createProduct(
    {
      name: "Pala de acero reforzada",
      sku: "VARIOS-PALA",
      barcode: "7701001000821",
      categoryId: await categoryId("Varios"),
      location: "Mostrador · Exhibidor 1",
      baseUnit: "unit",
      minStockBase: 3,
      avgCostBaseCents: 1_900_000,
      presentations: [
        {
          kind: "BULK",
          name: "Unidad",
          factor: 1,
          salePriceCents: 2_800_000,
          markupPercent: markup(2_800_000, 1_900_000, 1),
          isDefault: true,
          sortOrder: 0,
        },
      ],
    },
    seedActor,
  );

  // Opening stock. Mixed sack weights are intentional: they demonstrate real-weight costing.
  await adjustStock(
    { productId: engorde.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 10, presentationId: await defaultSack(engorde.id), weightPerSackBase: 40, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: engorde.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 4, presentationId: await defaultSack(engorde.id), weightPerSackBase: 39.6, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: engorde.id, mode: "BULK", movementType: "AJUSTE_POSITIVO", quantity: 18.5, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: postura.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 6, presentationId: await defaultSack(postura.id), weightPerSackBase: 49.8, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: maize.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 10, presentationId: await defaultSack(maize.id), weightPerSackBase: 50, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: maize.id, mode: "BULK", movementType: "AJUSTE_POSITIVO", quantity: 34, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: salvado.id, mode: "SACK", movementType: "AJUSTE_POSITIVO", quantity: 5, presentationId: await defaultSack(salvado.id), weightPerSackBase: 40, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: salvado.id, mode: "BULK", movementType: "AJUSTE_POSITIVO", quantity: 12.5, reason: "Saldo inicial de inventario" },
    seedActor,
  );
  await adjustStock(
    { productId: tool.id, mode: "BULK", movementType: "AJUSTE_POSITIVO", quantity: 12, reason: "Saldo inicial de inventario" },
    seedActor,
  );

  const engordePresentations = await db.presentations.where("productId").equals(engorde.id).toArray();
  const posturaPresentations = await db.presentations.where("productId").equals(postura.id).toArray();
  const maizePresentations = await db.presentations.where("productId").equals(maize.id).toArray();
  const salvadoPresentations = await db.presentations.where("productId").equals(salvado.id).toArray();

  const engordeSack = engordePresentations.find((p) => p.kind === "SACK" && p.isDefault)!;
  const engordeBulk = engordePresentations.find((p) => p.kind === "BULK" && p.isDefault)!;
  const posturaSack = posturaPresentations.find((p) => p.kind === "SACK" && p.isDefault)!;
  const posturaBulk = posturaPresentations.find((p) => p.kind === "BULK" && p.isDefault)!;
  const maizeSack = maizePresentations.find((p) => p.kind === "SACK" && p.isDefault)!;
  const salvadoSack = salvadoPresentations.find((p) => p.kind === "SACK" && p.isDefault)!;

  // One sent order ready to receive (partial deliveries can be simulated in CMR).
  const sentOrder = await createPurchaseOrder(
    {
      supplierId: supplierA.id,
      expectedDate: addDaysIso(now, 2),
      notes: "Entregar en bodega principal. Confirmar peso real de cada bulto.",
      lines: [
        {
          productId: engorde.id,
          sackPresentationId: engordeSack.id,
          sacks: 8,
          bulkBase: 0,
          unitCostBaseCents: 280_000,
        },
        {
          productId: maize.id,
          bulkBase: 25,
          unitCostBaseCents: 185_000,
          notes: "Granel en estibas",
        },
      ],
    },
    seedActor,
    nowIso,
  );
  await sendPurchaseOrder(sentOrder.order.id, seedActor);

  await createPurchaseOrder(
    {
      supplierId: supplierB.id,
      expectedDate: addDaysIso(now, 5),
      notes: "Pedido de reposición mensual.",
      lines: [
        { productId: postura.id, sackPresentationId: posturaSack.id, sacks: 8, bulkBase: 0, unitCostBaseCents: 265_000 },
        { productId: salvado.id, sackPresentationId: salvadoSack.id, sacks: 6, bulkBase: 0, unitCostBaseCents: 125_000 },
      ],
    },
    seedActor,
    nowIso,
  );

  await openCashSession({ openingFloatCents: 20_000_000, notes: "Apertura de turno mañana" }, seedActor);

  // Cash sale, mixed sack + bulk of the same product.
  const saleOneTotal =
    1 * engordeSack.salePriceCents + 3.5 * engordeBulk.salePriceCents;
  const cashReceived = Math.ceil(saleOneTotal / 500_000) * 500_000;
  await createSale(
    {
      items: [
        { productId: engorde.id, presentationId: engordeSack.id, quantity: 1 },
        { productId: engorde.id, presentationId: engordeBulk.id, quantity: 3.5 },
      ],
      payments: [{ method: "CASH", amountCents: saleOneTotal }],
      cashReceivedCents: cashReceived,
      customerName: "Cliente de mostrador",
    },
    seedActor,
  );

  // Sale requiring an automatic sack opening because Postura has no loose stock.
  const saleTwoItems = [
    { quantity: 1, price: posturaSack.salePriceCents },
    { quantity: 2.5, price: posturaBulk.salePriceCents },
  ];
  const saleTwoTotal = saleTwoItems.reduce((sum, item) => sum + Math.round(item.quantity * item.price), 0);
  const cashPart = Math.floor(saleTwoTotal / 2);
  await createSale(
    {
      items: [
        { productId: postura.id, presentationId: posturaSack.id, quantity: 1 },
        { productId: postura.id, presentationId: posturaBulk.id, quantity: 2.5 },
      ],
      payments: [
        { method: "CASH", amountCents: cashPart },
        { method: "TRANSFER", amountCents: saleTwoTotal - cashPart, reference: "Transferencia demo" },
      ],
      customerName: "Granja La Esperanza",
      confirmOpenSacks: true,
    },
    seedActor,
  );

  // Simple credit sale.
  await createSale(
    {
      items: [{ productId: maize.id, presentationId: maizeSack.id, quantity: 1 }],
      payments: [{ method: "CREDIT", amountCents: maizeSack.salePriceCents }],
      customerName: "Carlos Martínez",
      customerPhone: "573201112233",
      notes: "Crédito a 15 días. Pendiente de factura electrónica.",
    },
    seedActor,
  );

  // Demo data must not be uploaded to a production backend.
  await db.outbox.clear();
  await setMetaValue("seedVersion", SEED_VERSION);
}

async function defaultSack(productId: string): Promise<string> {
  const presentations = await db.presentations.where("productId").equals(productId).toArray();
  const sack = presentations.find((p) => p.kind === "SACK" && p.isDefault) ?? presentations.find((p) => p.kind === "SACK");
  if (!sack) throw new Error("El producto demo no tiene presentación de bulto");
  return sack.id;
}

/** Wipe every local table and reload the demo dataset. Used only by the settings screen. */
export async function resetDemoData(): Promise<void> {
  await Promise.all([
    ...TABLE_NAMES.map((name) => db.table(name).clear()),
    db.contacts.clear(),
    db.whatsappQueue.clear(),
    db.whatsappLogs.clear(),
  ]);
  seedPromise = null;
  await seedDemoData();
}
