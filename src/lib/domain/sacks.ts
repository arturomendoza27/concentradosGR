import { db } from "@/lib/db/db";
import { DomainError } from "./errors";
import { roundBase } from "./money";
import { appendMovement } from "./ledger";
import { enqueueRow } from "./outbox";
import type { Actor, Product, SackLot } from "./types";

/** Sealed sack lots in FIFO order. Pass a presentation to restrict to one sack size. */
export async function getSealedLots(productId: string, presentationId?: string | null): Promise<SackLot[]> {
  const lots = await db.sackLots.where("[productId+status]").equals([productId, "SEALED"]).toArray();
  return lots
    .filter((lot) => !presentationId || lot.presentationId === presentationId)
    .sort(
      (a, b) =>
        a.receivedAt.localeCompare(b.receivedAt) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
}

export interface OpenSackContext {
  reason: string;
  referenceType?: string | null;
  referenceId?: string | null;
  actor: Actor;
  createdAt: string;
  enqueue?: boolean;
}

/**
 * Explicitly open one sealed sack:
 *   sacks -1, bulk +real weight, total base unchanged.
 * The weighted-average cost does not change. One kardex row is written per sack.
 */
export async function openSackLot(
  lot: SackLot,
  product: Product,
  context: OpenSackContext,
): Promise<{ product: Product; weightBase: number }> {
  if (lot.status !== "SEALED") {
    throw new DomainError("SACK_NOT_SEALED", "El bulto ya no está cerrado.");
  }
  const openedAt = context.createdAt;
  const updatedLot: SackLot = {
    ...lot,
    status: "OPENED",
    remainingWeightBase: 0,
    openedAt,
  };
  await db.sackLots.put(updatedLot);

  const { product: updatedProduct } = await appendMovement({
    product,
    type: "APERTURA_BULTO",
    qtyBase: 0,
    sacksDelta: -1,
    bulkDelta: lot.weightBase,
    unitCostBaseCents: product.avgCostBaseCents,
    totalCostCents: 0,
    avgCostAfterCents: product.avgCostBaseCents,
    referenceType: context.referenceType ?? "APERTURA",
    referenceId: context.referenceId ?? null,
    notes: context.reason,
    actor: context.actor,
    createdAt: openedAt,
    enqueue: context.enqueue,
  });

  if (context.enqueue !== false) {
    await enqueueRow("sackLots", updatedLot.id, updatedLot as unknown as object, context.actor, openedAt);
  }

  return { product: updatedProduct, weightBase: roundBase(lot.weightBase) };
}

/** Open N sealed sacks FIFO, optionally restricted to a presentation. */
export async function openSacksFifo(
  input: OpenSackContext & {
    product: Product;
    quantity: number;
    presentationId?: string | null;
  },
): Promise<{ product: Product; weightBase: number; opened: number }> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new DomainError("INVALID_QUANTITY", "La cantidad de bultos debe ser un entero mayor que cero.");
  }
  let product = input.product;
  const lots = (await getSealedLots(product.id, input.presentationId)).slice(0, input.quantity);
  if (lots.length < input.quantity) {
    throw new DomainError("INSUFFICIENT_SACKS", `No hay ${input.quantity} bulto(s) cerrado(s) disponibles.`);
  }
  let weightBase = 0;
  for (const lot of lots) {
    const result = await openSackLot(lot, product, input);
    product = result.product;
    weightBase = roundBase(weightBase + result.weightBase);
  }
  return { product, weightBase, opened: lots.length };
}
