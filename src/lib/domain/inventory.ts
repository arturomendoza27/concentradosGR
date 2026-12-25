import { db, WRITE_TABLES } from "@/lib/db/db";
import { DomainError } from "./errors";
import { newId } from "./ids";
import { appendMovement } from "./ledger";
import { priceFromMarkup, roundBase, roundMoney } from "./money";
import { audit, enqueueRow } from "./outbox";
import { assertPermission } from "./permissions";
import { getSealedLots, openSacksFifo } from "./sacks";
import type {
  Actor,
  BaseUnit,
  KardexMovement,
  MovementType,
  Presentation,
  PresentationKind,
  Product,
  SackLot,
} from "./types";

export interface PresentationInput {
  id?: string;
  kind: PresentationKind;
  name: string;
  factor: number;
  salePriceCents: number;
  markupPercent?: number | null;
  isDefault?: boolean;
  active?: boolean;
  sortOrder?: number;
}

export interface CreateProductInput {
  name: string;
  sku: string;
  barcode?: string | null;
  categoryId: string;
  location?: string | null;
  baseUnit: BaseUnit;
  sackWeightNominal?: number | null;
  minStockBase?: number;
  avgCostBaseCents: number;
  active?: boolean;
  presentations: PresentationInput[];
}

export interface UpdateProductInput {
  id: string;
  name?: string;
  sku?: string;
  barcode?: string | null;
  categoryId?: string;
  location?: string | null;
  baseUnit?: BaseUnit;
  sackWeightNominal?: number | null;
  minStockBase?: number;
  /** Only editable while the product has no stock and no kardex movements. */
  avgCostBaseCents?: number;
  active?: boolean;
  /** Full presentation list. Omitted existing presentations are deactivated. */
  presentations?: PresentationInput[];
}

export interface BulkPriceInput {
  categoryId?: string | null;
  kind?: PresentationKind | null;
  mode: "SET_MARKUP" | "ADJUST_PERCENT";
  /** Markup percentage or price change percentage. */
  value: number;
}

export interface AdjustStockInput {
  productId: string;
  mode: "SACK" | "BULK";
  movementType: "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO" | "MERMA_GRANEL";
  quantity: number;
  presentationId?: string | null;
  weightPerSackBase?: number | null;
  reason: string;
}

const BASE_UNITS: BaseUnit[] = ["kg", "lb", "unit"];

function requireText(value: string | undefined, field: string): string {
  const text = (value ?? "").trim();
  if (!text) throw new DomainError("INVALID_INPUT", `${field} es obligatorio.`);
  return text;
}

function normalizeCode(value: string | null | undefined): string | null {
  const code = (value ?? "").trim();
  return code ? code : null;
}

function validatePresentation(input: PresentationInput): void {
  if (input.kind !== "SACK" && input.kind !== "BULK") {
    throw new DomainError("INVALID_PRESENTATION", "Tipo de presentación inválido.");
  }
  requireText(input.name, "El nombre de la presentación");
  if (!Number.isFinite(input.factor) || input.factor <= 0) {
    throw new DomainError("INVALID_FACTOR", "El factor de conversión debe ser mayor que cero.");
  }
  if (!Number.isFinite(input.salePriceCents) || input.salePriceCents < 0) {
    throw new DomainError("INVALID_PRICE", "El precio de venta no puede ser negativo.");
  }
  if (input.kind === "SACK" && Math.abs(input.factor - Math.round(input.factor)) > 0.0001) {
    // A sack can be 40 kg or 50 lb; it must be a whole bag, but fractional nominal weight is fine.
  }
}

/** Apply a markup when requested, otherwise keep the manual price. */
function effectivePrice(
  input: PresentationInput,
  avgCostBaseCents: number,
): { salePriceCents: number; markupPercent: number | null } {
  if (input.markupPercent !== null && input.markupPercent !== undefined && avgCostBaseCents > 0) {
    return {
      salePriceCents: priceFromMarkup(avgCostBaseCents, input.factor, input.markupPercent),
      markupPercent: input.markupPercent,
    };
  }
  return { salePriceCents: roundMoney(input.salePriceCents), markupPercent: input.markupPercent ?? null };
}

function normalizeDefaults(presentations: Presentation[]): Presentation[] {
  const result = presentations.map((p) => ({ ...p }));
  for (const kind of ["SACK", "BULK"] as PresentationKind[]) {
    const ofKind = result.filter((p) => p.kind === kind);
    const active = ofKind.filter((p) => p.active);
    if (active.length === 0) {
      ofKind.forEach((p) => (p.isDefault = false));
      continue;
    }
    const defaults = active.filter((p) => p.isDefault);
    if (defaults.length > 1) defaults.slice(1).forEach((p) => (p.isDefault = false));
    if (defaults.length === 0) active[0].isDefault = true;
    ofKind.filter((p) => !p.active).forEach((p) => (p.isDefault = false));
  }
  return result;
}

function deriveSackWeightNominal(presentations: Presentation[], requested?: number | null): number | null {
  const sacks = presentations.filter((p) => p.kind === "SACK" && p.active);
  const defaultSack = sacks.find((p) => p.isDefault) ?? sacks[0];
  if (defaultSack) return defaultSack.factor;
  return requested ?? null;
}

export async function createProduct(input: CreateProductInput, actor: Actor): Promise<Product> {
  assertPermission(actor, "inventory.edit");
  const now = new Date().toISOString();
  const name = requireText(input.name, "El nombre");
  const sku = requireText(input.sku, "El SKU").toUpperCase();
  const barcode = normalizeCode(input.barcode);
  if (!BASE_UNITS.includes(input.baseUnit)) {
    throw new DomainError("INVALID_BASE_UNIT", "La unidad base debe ser kg, lb o unidad.");
  }
  if (!Number.isFinite(input.avgCostBaseCents) || input.avgCostBaseCents < 0) {
    throw new DomainError("INVALID_COST", "El costo promedio no puede ser negativo.");
  }
  if (!Number.isFinite(input.minStockBase ?? 0) || (input.minStockBase ?? 0) < 0) {
    throw new DomainError("INVALID_MIN_STOCK", "El stock mínimo no puede ser negativo.");
  }
  if (!input.presentations?.length) {
    throw new DomainError("INVALID_PRESENTATIONS", "Agrega al menos una presentación de venta.");
  }

  return db.transaction("rw", WRITE_TABLES, async () => {
    const category = await db.categories.get(input.categoryId);
    if (!category) throw new DomainError("CATEGORY_NOT_FOUND", "La categoría seleccionada no existe.");

    const sameSku = await db.products.where("sku").equalsIgnoreCase(sku).first();
    if (sameSku) throw new DomainError("SKU_DUPLICATE", `El SKU ${sku} ya está registrado.`);
    if (barcode) {
      const sameBarcode = await db.products.where("barcode").equalsIgnoreCase(barcode).first();
      if (sameBarcode) throw new DomainError("BARCODE_DUPLICATE", "El código de barras ya está registrado.");
    }

    const productId = newId();
    let presentations: Presentation[] = input.presentations.map((raw, index) => {
      validatePresentation(raw);
      const price = effectivePrice(raw, input.avgCostBaseCents);
      return {
        id: newId(),
        productId,
        kind: raw.kind,
        name: raw.name.trim(),
        factor: raw.factor,
        salePriceCents: price.salePriceCents,
        markupPercent: price.markupPercent,
        isDefault: raw.isDefault === true,
        active: raw.active !== false,
        sortOrder: raw.sortOrder ?? index,
        createdAt: now,
        updatedAt: now,
      };
    });
    presentations = normalizeDefaults(presentations);

    const activePresentations = presentations.filter((p) => p.active);
    if (activePresentations.length === 0) {
      throw new DomainError("INVALID_PRESENTATIONS", "Debe quedar al menos una presentación activa.");
    }

    const product: Product = {
      id: productId,
      name,
      sku,
      barcode,
      categoryId: input.categoryId,
      location: input.location?.trim() || null,
      baseUnit: input.baseUnit,
      sackWeightNominal: deriveSackWeightNominal(presentations, input.sackWeightNominal),
      stockSacksClosed: 0,
      stockClosedBase: 0,
      stockBulkBase: 0,
      minStockBase: roundBase(input.minStockBase ?? 0),
      avgCostBaseCents: input.avgCostBaseCents,
      active: input.active !== false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await db.products.add(product);
    await db.presentations.bulkAdd(presentations);
    await enqueueRow("products", product.id, product as unknown as object, actor, now);
    for (const presentation of presentations) {
      await enqueueRow("presentations", presentation.id, presentation as unknown as object, actor, now);
    }
    await audit(actor, "PRODUCT_CREATED", "product", product.id, `${product.name} (${product.sku})`, now);
    return product;
  });
}

export async function updateProduct(input: UpdateProductInput, actor: Actor): Promise<Product> {
  assertPermission(actor, "inventory.edit");
  const now = new Date().toISOString();

  return db.transaction("rw", WRITE_TABLES, async () => {
    const current = await db.products.get(input.id);
    if (!current) throw new DomainError("PRODUCT_NOT_FOUND", "El producto no existe.");
    const movements = await db.kardexMovements.where("productId").equals(current.id).count();
    const stockNow = current.stockClosedBase + current.stockBulkBase;
    if (input.baseUnit && input.baseUnit !== current.baseUnit) {
      if (movements > 0) {
        throw new DomainError(
          "BASE_UNIT_LOCKED",
          "No se puede cambiar la unidad base de un producto con movimientos de kardex.",
        );
      }
      if (!BASE_UNITS.includes(input.baseUnit)) {
        throw new DomainError("INVALID_BASE_UNIT", "La unidad base debe ser kg, lb o unidad.");
      }
    }
    if (input.avgCostBaseCents !== undefined) {
      if (!Number.isFinite(input.avgCostBaseCents) || input.avgCostBaseCents < 0) {
        throw new DomainError("INVALID_COST", "El costo promedio no puede ser negativo.");
      }
      if (Math.abs(input.avgCostBaseCents - current.avgCostBaseCents) > 0.000001) {
        if (movements > 0 || stockNow > 0.000001) {
          throw new DomainError(
            "COST_LOCKED",
            "El costo promedio se calcula con las recepciones. Solo puedes editarlo antes de tener movimientos.",
          );
        }
      }
    }
    const nextAvgCost = input.avgCostBaseCents ?? current.avgCostBaseCents;

    const name = input.name !== undefined ? requireText(input.name, "El nombre") : current.name;
    const sku = input.sku !== undefined ? requireText(input.sku, "El SKU").toUpperCase() : current.sku;
    const barcode = input.barcode !== undefined ? normalizeCode(input.barcode) : current.barcode ?? null;
    const location = input.location !== undefined ? input.location?.trim() || null : current.location ?? null;
    const categoryId = input.categoryId ?? current.categoryId;
    const category = await db.categories.get(categoryId);
    if (!category) throw new DomainError("CATEGORY_NOT_FOUND", "La categoría seleccionada no existe.");

    if (sku !== current.sku) {
      const sameSku = await db.products.where("sku").equalsIgnoreCase(sku).first();
      if (sameSku && sameSku.id !== current.id) {
        throw new DomainError("SKU_DUPLICATE", `El SKU ${sku} ya está registrado.`);
      }
    }
    if (barcode && barcode !== current.barcode) {
      const sameBarcode = await db.products.where("barcode").equalsIgnoreCase(barcode).first();
      if (sameBarcode && sameBarcode.id !== current.id) {
        throw new DomainError("BARCODE_DUPLICATE", "El código de barras ya está registrado.");
      }
    }

    const active = input.active ?? current.active;
    const stockTotal = current.stockClosedBase + current.stockBulkBase;
    if (!active && stockTotal > 0.000001) {
      throw new DomainError("PRODUCT_HAS_STOCK", "No puedes desactivar un producto con stock disponible.");
    }

    let allPresentations = await db.presentations.where("productId").equals(current.id).toArray();
    if (input.presentations) {
      if (!input.presentations.length) {
        throw new DomainError("INVALID_PRESENTATIONS", "Agrega al menos una presentación de venta.");
      }
      const existingById = new Map(allPresentations.map((p) => [p.id, p]));
      const keptIds = new Set<string>();
      const nextList: Presentation[] = [];

      for (const [index, raw] of input.presentations.entries()) {
        if (raw.id) {
          const existing = existingById.get(raw.id);
          if (!existing) throw new DomainError("PRESENTATION_NOT_FOUND", "La presentación no pertenece al producto.");
          if (existing.kind !== raw.kind) {
            throw new DomainError("PRESENTATION_KIND_LOCKED", "No se puede cambiar el tipo de una presentación.");
          }
          validatePresentation(raw);
          const price = effectivePrice(raw, nextAvgCost);
          nextList.push({
            ...existing,
            name: raw.name.trim(),
            factor: raw.factor,
            salePriceCents: price.salePriceCents,
            markupPercent: price.markupPercent,
            isDefault: raw.isDefault === true,
            active: raw.active !== false,
            sortOrder: raw.sortOrder ?? index,
            updatedAt: now,
          });
          keptIds.add(existing.id);
        } else {
          validatePresentation(raw);
          const price = effectivePrice(raw, nextAvgCost);
          nextList.push({
            id: newId(),
            productId: current.id,
            kind: raw.kind,
            name: raw.name.trim(),
            factor: raw.factor,
            salePriceCents: price.salePriceCents,
            markupPercent: price.markupPercent,
            isDefault: raw.isDefault === true,
            active: raw.active !== false,
            sortOrder: raw.sortOrder ?? index,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      // Deactivate omitted presentations that are not physically holding sealed sacks.
      for (const existing of allPresentations) {
        if (keptIds.has(existing.id)) continue;
        if (existing.active && existing.kind === "SACK") {
          const sealedCount = await db.sackLots
            .where("[productId+presentationId+status]")
            .equals([current.id, existing.id, "SEALED"])
            .count();
          if (sealedCount > 0) {
            throw new DomainError(
              "PRESENTATION_HAS_STOCK",
              `No puedes quitar "${existing.name}" porque tiene bultos cerrados en inventario.`,
            );
          }
        }
        nextList.push({ ...existing, active: false, isDefault: false, updatedAt: now });
      }

      allPresentations = normalizeDefaults(nextList);
      if (!allPresentations.some((p) => p.active)) {
        throw new DomainError("INVALID_PRESENTATIONS", "Debe quedar al menos una presentación activa.");
      }
      await db.presentations.bulkPut(allPresentations);
      for (const presentation of allPresentations) {
        await enqueueRow("presentations", presentation.id, presentation as unknown as object, actor, now);
      }
    }

    const updated: Product = {
      ...current,
      name,
      sku,
      barcode,
      categoryId,
      location,
      baseUnit: input.baseUnit ?? current.baseUnit,
      sackWeightNominal:
        input.presentations !== undefined
          ? deriveSackWeightNominal(allPresentations)
          : input.sackWeightNominal !== undefined
            ? input.sackWeightNominal
            : current.sackWeightNominal,
      minStockBase:
        input.minStockBase !== undefined ? roundBase(Math.max(0, input.minStockBase)) : current.minStockBase,
      avgCostBaseCents: nextAvgCost,
      active,
      updatedAt: now,
    };
    await db.products.put(updated);
    await enqueueRow("products", updated.id, updated as unknown as object, actor, now);
    await audit(actor, "PRODUCT_UPDATED", "product", updated.id, `${updated.name} (${updated.sku})`, now);
    return updated;
  });
}

export async function deleteProduct(productId: string, actor: Actor): Promise<void> {
  assertPermission(actor, "inventory.edit");
  const now = new Date().toISOString();
  await db.transaction("rw", WRITE_TABLES, async () => {
    const product = await db.products.get(productId);
    if (!product) throw new DomainError("PRODUCT_NOT_FOUND", "El producto no existe.");
    const stock = roundBase(product.stockClosedBase + product.stockBulkBase);
    if (stock > 0.000001) {
      throw new DomainError("PRODUCT_HAS_STOCK", "No puedes eliminar un producto con stock. Ajusta el inventario primero.");
    }
    const archived: Product = { ...product, active: false, deletedAt: now, updatedAt: now };
    await db.products.put(archived);
    const presentations = await db.presentations.where("productId").equals(productId).toArray();
    await db.presentations.bulkPut(presentations.map((p) => ({ ...p, active: false, isDefault: false, updatedAt: now })));
    await enqueueRow("products", archived.id, archived as unknown as object, actor, now);
    for (const presentation of presentations) {
      await enqueueRow(
        "presentations",
        presentation.id,
        { ...presentation, active: false, isDefault: false, updatedAt: now } as unknown as object,
        actor,
        now,
      );
    }
    await audit(actor, "PRODUCT_ARCHIVED", "product", product.id, `${product.name} (${product.sku})`, now);
  });
}

export async function bulkUpdatePrices(
  input: BulkPriceInput,
  actor: Actor,
): Promise<{ updated: number; skipped: number }> {
  assertPermission(actor, "pricing.bulk");
  if (!Number.isFinite(input.value)) throw new DomainError("INVALID_PRICE", "Ingresa un porcentaje válido.");
  const now = new Date().toISOString();

  return db.transaction("rw", WRITE_TABLES, async () => {
    let products = (await db.products.toArray()).filter((p) => p.active && !p.deletedAt);
    if (input.categoryId) products = products.filter((p) => p.categoryId === input.categoryId);

    let updated = 0;
    let skipped = 0;
    for (const product of products) {
      const presentations = await db.presentations.where("productId").equals(product.id).toArray();
      for (const presentation of presentations) {
        if (!presentation.active) continue;
        if (input.kind && presentation.kind !== input.kind) continue;

        let nextPrice: number;
        let nextMarkup: number | null;
        if (input.mode === "SET_MARKUP") {
          if (product.avgCostBaseCents <= 0) {
            skipped += 1;
            continue;
          }
          nextPrice = priceFromMarkup(product.avgCostBaseCents, presentation.factor, input.value);
          nextMarkup = input.value;
        } else {
          nextPrice = roundMoney(presentation.salePriceCents * (1 + input.value / 100));
          nextMarkup =
            product.avgCostBaseCents > 0
              ? ((nextPrice - product.avgCostBaseCents * presentation.factor) /
                  (product.avgCostBaseCents * presentation.factor)) *
                100
              : null;
        }
        if (nextPrice < 0) nextPrice = 0;
        const next: Presentation = {
          ...presentation,
          salePriceCents: nextPrice,
          markupPercent: nextMarkup,
          updatedAt: now,
        };
        await db.presentations.put(next);
        await enqueueRow("presentations", next.id, next as unknown as object, actor, now);
        updated += 1;
      }
    }

    await audit(
      actor,
      "PRICES_BULK_UPDATED",
      "presentation",
      input.categoryId ?? "all",
      `${input.mode === "SET_MARKUP" ? "Margen" : "Ajuste"} ${input.value}% · ${updated} presentaciones actualizadas, ${skipped} omitidas`,
      now,
    );
    return { updated, skipped };
  });
}

export interface AdjustStockResult {
  product: Product;
  movement: KardexMovement;
}

/**
 * Manual adjustment or shrinkage.
 * - Positive adjustment creates lots for sealed sacks at the current average cost.
 * - Negative bulk can be AJUSTE_NEGATIVO or MERMA_GRANEL.
 * - Negative sacks consume FIFO lots and can only be AJUSTE_NEGATIVO.
 */
export async function adjustStock(input: AdjustStockInput, actor: Actor): Promise<AdjustStockResult> {
  assertPermission(actor, "inventory.adjust");
  const now = new Date().toISOString();
  const reason = requireText(input.reason, "El motivo");
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new DomainError("INVALID_QUANTITY", "La cantidad debe ser mayor que cero.");
  }

  return db.transaction("rw", WRITE_TABLES, async () => {
    const product = await db.products.get(input.productId);
    if (!product) throw new DomainError("PRODUCT_NOT_FOUND", "El producto no existe.");
    const beforeStock = product.stockClosedBase + product.stockBulkBase;

    if (input.movementType === "MERMA_GRANEL" && input.mode !== "BULK") {
      throw new DomainError("INVALID_MOVEMENT", "La merma solo se registra sobre producto a granel.");
    }
    if (input.movementType === "AJUSTE_POSITIVO") {
      if (input.mode === "BULK") {
        const qty = roundBase(input.quantity);
        const cost = roundMoney(qty * product.avgCostBaseCents);
        const { product: updated, movement } = await appendMovement({
          product,
          type: "AJUSTE_POSITIVO",
          qtyBase: qty,
          sacksDelta: 0,
          bulkDelta: qty,
          unitCostBaseCents: product.avgCostBaseCents,
          totalCostCents: cost,
          avgCostAfterCents: product.avgCostBaseCents,
          referenceType: "AJUSTE",
          referenceId: null,
          notes: reason,
          actor,
          createdAt: now,
        });
        await audit(actor, "STOCK_ADJUSTED", "product", product.id, `${product.name}: +${qty} ${product.baseUnit} a granel · ${reason}`, now);
        return { product: updated, movement };
      }

      // Positive sealed sacks.
      if (!Number.isInteger(input.quantity)) {
        throw new DomainError("INVALID_QUANTITY", "La cantidad de bultos debe ser un entero.");
      }
      if (!input.presentationId) {
        throw new DomainError("INVALID_PRESENTATION", "Selecciona la presentación del bulto.");
      }
      const presentation = await db.presentations.get(input.presentationId);
      if (!presentation || presentation.productId !== product.id || presentation.kind !== "SACK") {
        throw new DomainError("INVALID_PRESENTATION", "La presentación no es un bulto de este producto.");
      }
      const weightPerSack = roundBase(input.weightPerSackBase ?? presentation.factor);
      if (weightPerSack <= 0) throw new DomainError("INVALID_WEIGHT", "El peso del bulto debe ser mayor que cero.");
      const lots: SackLot[] = [];
      for (let i = 0; i < input.quantity; i += 1) {
        lots.push({
          id: newId(),
          productId: product.id,
          presentationId: presentation.id,
          weightBase: weightPerSack,
          remainingWeightBase: weightPerSack,
          unitCostBaseCents: product.avgCostBaseCents,
          receivedAt: now,
          receiptId: null,
          status: "SEALED",
          createdAt: now,
        });
      }
      await db.sackLots.bulkAdd(lots);
      for (const lot of lots) await enqueueRow("sackLots", lot.id, lot as unknown as object, actor, now);

      const qtyBase = roundBase(weightPerSack * input.quantity);
      const cost = roundMoney(qtyBase * product.avgCostBaseCents);
      const { product: updated, movement } = await appendMovement({
        product,
        type: "AJUSTE_POSITIVO",
        qtyBase,
        sacksDelta: input.quantity,
        bulkDelta: 0,
        unitCostBaseCents: product.avgCostBaseCents,
        totalCostCents: cost,
        avgCostAfterCents: product.avgCostBaseCents,
        referenceType: "AJUSTE",
        referenceId: null,
        notes: reason,
        actor,
        createdAt: now,
      });
      await audit(
        actor,
        "STOCK_ADJUSTED",
        "product",
        product.id,
        `${product.name}: +${input.quantity} bulto(s) de ${weightPerSack} ${product.baseUnit} · ${reason}`,
        now,
      );
      return { product: updated, movement };
    }

    if (input.mode === "BULK") {
      const qty = roundBase(input.quantity);
      if (qty > product.stockBulkBase + 0.000001) {
        throw new DomainError("INSUFFICIENT_BULK", `Solo hay ${product.stockBulkBase} ${product.baseUnit} a granel.`);
      }
      const cost = -roundMoney(qty * product.avgCostBaseCents);
      const { product: updated, movement } = await appendMovement({
        product,
        type: input.movementType,
        qtyBase: -qty,
        sacksDelta: 0,
        bulkDelta: -qty,
        unitCostBaseCents: product.avgCostBaseCents,
        totalCostCents: cost,
        avgCostAfterCents: product.avgCostBaseCents,
        referenceType: input.movementType === "MERMA_GRANEL" ? "MERMA" : "AJUSTE",
        referenceId: null,
        notes: reason,
        actor,
        createdAt: now,
      });
      await audit(actor, "STOCK_ADJUSTED", "product", product.id, `${product.name}: -${qty} ${product.baseUnit} a granel (${input.movementType}) · ${reason}`, now);
      return { product: updated, movement };
    }

    // Negative sealed sacks.
    if (!Number.isInteger(input.quantity)) {
      throw new DomainError("INVALID_QUANTITY", "La cantidad de bultos debe ser un entero.");
    }
    let lots = await getSealedLots(product.id, input.presentationId ?? null);
    lots = lots.slice(0, input.quantity);
    if (lots.length < input.quantity) {
      throw new DomainError("INSUFFICIENT_SACKS", "No hay suficientes bultos cerrados para el ajuste.");
    }
    const totalWeight = roundBase(lots.reduce((sum, lot) => sum + lot.weightBase, 0));
    const cost = -roundMoney(totalWeight * product.avgCostBaseCents);
    for (const lot of lots) {
      const consumed: SackLot = { ...lot, status: "CONSUMED", remainingWeightBase: 0 };
      await db.sackLots.put(consumed);
      await enqueueRow("sackLots", consumed.id, consumed as unknown as object, actor, now);
    }
    const { product: updated, movement } = await appendMovement({
      product,
      type: "AJUSTE_NEGATIVO",
      qtyBase: -totalWeight,
      sacksDelta: -lots.length,
      bulkDelta: 0,
      unitCostBaseCents: product.avgCostBaseCents,
      totalCostCents: cost,
      avgCostAfterCents: product.avgCostBaseCents,
      referenceType: "AJUSTE",
      referenceId: null,
      notes: reason,
      actor,
      createdAt: now,
    });
    await audit(
      actor,
      "STOCK_ADJUSTED",
      "product",
      product.id,
      `${product.name}: -${lots.length} bulto(s) cerrado(s) (${totalWeight} ${product.baseUnit}) · ${reason}`,
      now,
    );
    return { product: updated, movement };
  });
}

export async function openSacksManually(
  input: { productId: string; presentationId?: string | null; quantity: number; reason: string },
  actor: Actor,
): Promise<{ product: Product; weightBase: number }> {
  assertPermission(actor, "inventory.adjust");
  const now = new Date().toISOString();
  const reason = requireText(input.reason, "El motivo");
  return db.transaction("rw", WRITE_TABLES, async () => {
    const product = await db.products.get(input.productId);
    if (!product) throw new DomainError("PRODUCT_NOT_FOUND", "El producto no existe.");
    const result = await openSacksFifo({
      product,
      presentationId: input.presentationId,
      quantity: input.quantity,
      reason,
      referenceType: "APERTURA",
      referenceId: null,
      actor,
      createdAt: now,
    });
    await audit(
      actor,
      "SACKS_OPENED",
      "product",
      product.id,
      `${product.name}: ${input.quantity} bulto(s) abiertos, +${result.weightBase} ${product.baseUnit} a granel · ${reason}`,
      now,
    );
    return { product: result.product, weightBase: result.weightBase };
  });
}

export async function getLowStockProducts(): Promise<Product[]> {
  const products = (await db.products.toArray()).filter((p) => p.active && !p.deletedAt);
  return products.filter((p) => p.stockClosedBase + p.stockBulkBase <= p.minStockBase);
}

export { appendMovement, getSealedLots };
