import { db } from "@/lib/db/db";
import { DomainError } from "./errors";
import { newId } from "./ids";
import { nextCounter } from "./meta";
import { roundBase } from "./money";
import { enqueueRow } from "./outbox";
import type { Actor, KardexMovement, MovementType, Product } from "./types";

export interface MovementInput {
  product: Product;
  type: MovementType;
  /** Signed movement in base units. Opening a sack is always 0. */
  qtyBase: number;
  sacksDelta: number;
  bulkDelta: number;
  unitCostBaseCents: number;
  totalCostCents: number;
  avgCostAfterCents: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  actor: Actor;
  createdAt: string;
  enqueue?: boolean;
}

/**
 * Append an immutable kardex row and update the product's projected balances.
 *
 * The closed-sack weight delta is derived as qtyBase - bulkDelta. This single rule keeps
 * the two stock dimensions consistent for receipts, sales, openings and adjustments.
 */
export async function appendMovement(
  input: MovementInput,
): Promise<{ movement: KardexMovement; product: Product }> {
  const {
    product,
    qtyBase,
    sacksDelta,
    bulkDelta,
    unitCostBaseCents,
    totalCostCents,
    avgCostAfterCents,
    actor,
    createdAt,
  } = input;

  const closedBaseDelta = roundBase(qtyBase - bulkDelta);
  const newSacks = product.stockSacksClosed + sacksDelta;
  const newClosedBase = roundBase(product.stockClosedBase + closedBaseDelta);
  const newBulkBase = roundBase(product.stockBulkBase + bulkDelta);
  const newTotal = roundBase(newClosedBase + newBulkBase);

  if (newSacks < -1e-6 || newClosedBase < -1e-6 || newBulkBase < -1e-6) {
    throw new DomainError(
      "NEGATIVE_STOCK",
      `El movimiento dejaría stock negativo en ${product.name}. Revisa las existencias.`,
    );
  }

  const updated: Product = {
    ...product,
    stockSacksClosed: Math.max(0, newSacks),
    stockClosedBase: Math.max(0, newClosedBase),
    stockBulkBase: Math.max(0, newBulkBase),
    avgCostBaseCents: avgCostAfterCents,
    updatedAt: createdAt,
  };

  const sequence = await nextCounter("kardex");
  const movement: KardexMovement = {
    id: newId(),
    sequence,
    productId: product.id,
    type: input.type,
    qtyBase: roundBase(qtyBase),
    sacksDelta,
    bulkDelta: roundBase(bulkDelta),
    unitCostBaseCents,
    totalCostCents: Math.round(totalCostCents),
    avgCostAfterCents,
    balanceSacksClosed: updated.stockSacksClosed,
    balanceClosedBase: updated.stockClosedBase,
    balanceBulkBase: updated.stockBulkBase,
    balanceTotalBase: newTotal,
    referenceType: input.referenceType ?? null,
    referenceId: input.referenceId ?? null,
    notes: input.notes ?? null,
    userId: actor.id,
    userName: actor.name,
    createdAt,
  };

  await db.products.put(updated);
  await db.kardexMovements.add(movement);

  // Product stock/avg-cost caches are projections of the kardex. They are recalculated by
  // the server trigger on kardex_movements, so only the immutable movement travels.
  if (input.enqueue !== false) {
    await enqueueRow("kardexMovements", movement.id, movement as unknown as object, actor, createdAt);
  }

  return { movement, product: updated };
}

/** Weighted-average cost after adding a receipt. */
export function weightedAverageCost(
  oldBase: number,
  oldAvgCents: number,
  incomingBase: number,
  incomingUnitCostCents: number,
): number {
  const total = oldBase + incomingBase;
  if (total <= 1e-9) return incomingUnitCostCents;
  return (oldBase * oldAvgCents + incomingBase * incomingUnitCostCents) / total;
}
