import { db, WRITE_TABLES } from "@/lib/db/db";
import { DomainError } from "./errors";
import { documentNumber, newId, toIso } from "./ids";
import { appendMovement } from "./ledger";
import { nextCounter } from "./meta";
import { roundBase, roundMoney } from "./money";
import { audit, enqueueRow } from "./outbox";
import { assertPermission } from "./permissions";
import { getSealedLots, openSackLot } from "./sacks";
import type {
  Actor,
  CartPlan,
  CartPlanOpen,
  CashMovement,
  PaymentMethod,
  Presentation,
  Product,
  Sale,
  SaleItem,
  SaleLineDraft,
  SalePayment,
  SaleResult,
  SackLot,
} from "./types";

export interface SalePaymentInput {
  method: PaymentMethod;
  amountCents: number;
  reference?: string | null;
}

export interface CreateSaleInput {
  items: SaleLineDraft[];
  payments: SalePaymentInput[];
  discountCents?: number;
  customerName?: string | null;
  customerPhone?: string | null;
  customerDoc?: string | null;
  notes?: string | null;
  /** Cash handed over by the customer. Defaults to the cash amount applied. */
  cashReceivedCents?: number | null;
  /** Required when the plan needs to open sealed sacks to cover bulk sales. */
  confirmOpenSacks?: boolean;
}

interface PreparedLine {
  draft: SaleLineDraft;
  product: Product;
  presentation: Presentation;
  grossCents: number;
}

interface InternalCartPlan {
  plan: CartPlan;
  saleLines: PreparedLine[];
}

const PAYMENT_METHODS: PaymentMethod[] = ["CASH", "TRANSFER", "CREDIT"];

function emptyPlan(errors: string[] = []): InternalCartPlan {
  return {
    plan: { valid: errors.length === 0, errors, needsOpenSacks: false, opens: [] },
    saleLines: [],
  };
}

/**
 * Pure availability planner.
 *
 * 1. Reserve the exact sealed lots that will be sold as whole sacks.
 * 2. Cover bulk demand with existing loose stock.
 * 3. If loose stock is insufficient, choose the oldest unreserved sealed sacks to open.
 *
 * This guarantees a mixed ticket (N sacks + M kg) never consumes the same sack twice.
 */
async function buildCartPlan(items: SaleLineDraft[]): Promise<InternalCartPlan> {
  if (!items?.length) return emptyPlan(["Agrega al menos un producto al carrito."]);

  const grouped = new Map<string, SaleLineDraft[]>();
  for (const item of items) {
    if (!item.productId || !item.presentationId) {
      return emptyPlan(["Hay una línea del carrito incompleta."]);
    }
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      return emptyPlan(["Todas las cantidades deben ser mayores que cero."]);
    }
    const list = grouped.get(item.productId) ?? [];
    list.push(item);
    grouped.set(item.productId, list);
  }

  const errors: string[] = [];
  const opens: CartPlanOpen[] = [];
  const saleLines: PreparedLine[] = [];

  for (const [productId, lines] of grouped) {
    const product = await db.products.get(productId);
    if (!product || !product.active || product.deletedAt) {
      errors.push("Uno de los productos del carrito ya no está disponible.");
      continue;
    }
    const presentations = (await db.presentations.where("productId").equals(productId).toArray()).filter(
      (p) => p.active,
    );
    const presentationById = new Map(presentations.map((p) => [p.id, p]));
    const sealedLots = (await getSealedLots(productId)).filter((lot) => lot.status === "SEALED");

    const sackDemand = new Map<string, number>();
    let bulkNeed = 0;

    for (const line of lines) {
      const presentation = presentationById.get(line.presentationId);
      if (!presentation) {
        errors.push("Una presentación del carrito ya no está activa.");
        continue;
      }
      if (presentation.kind === "SACK") {
        if (!Number.isInteger(line.quantity)) {
          errors.push(`${presentation.name}: la cantidad de bultos debe ser entera.`);
          continue;
        }
        sackDemand.set(presentation.id, (sackDemand.get(presentation.id) ?? 0) + line.quantity);
      } else {
        bulkNeed = roundBase(bulkNeed + line.quantity * presentation.factor);
      }
      saleLines.push({
        draft: line,
        product,
        presentation,
        grossCents: roundMoney(line.quantity * presentation.salePriceCents),
      });
    }

    // Reserve whole sacks before deciding which sacks can be opened.
    const reservedIds = new Set<string>();
    for (const [presentationId, demand] of sackDemand) {
      const presentation = presentationById.get(presentationId);
      const lots = sealedLots.filter((lot) => lot.presentationId === presentationId);
      if (lots.length < demand) {
        errors.push(
          `${product.name} · ${presentation?.name ?? "bulto"}: hay ${lots.length} bulto(s) y necesitas ${demand}.`,
        );
        continue;
      }
      lots.slice(0, demand).forEach((lot) => reservedIds.add(lot.id));
    }

    // Cover bulk. Any shortage is resolved by opening the oldest unreserved sacks.
    if (bulkNeed > 0) {
      let availableBulk = product.stockBulkBase;
      if (availableBulk + 0.000001 < bulkNeed) {
        let shortage = roundBase(bulkNeed - availableBulk);
        const openable = sealedLots.filter((lot) => !reservedIds.has(lot.id));
        for (const lot of openable) {
          if (shortage <= 0.000001) break;
          const presentation = presentationById.get(lot.presentationId);
          opens.push({
            lotId: lot.id,
            productId: product.id,
            productName: product.name,
            presentationId: lot.presentationId,
            presentationName: presentation?.name ?? "Bulto",
            weightBase: lot.weightBase,
            baseUnit: product.baseUnit,
          });
          availableBulk = roundBase(availableBulk + lot.weightBase);
          shortage = roundBase(bulkNeed - availableBulk);
          reservedIds.add(lot.id);
        }
        if (shortage > 0.000001) {
          errors.push(
            `${product.name}: no hay suficiente granel ni bultos disponibles para cubrir ${bulkNeed} ${product.baseUnit}.`,
          );
        }
      }
    }
  }

  if (errors.length > 0) {
    return {
      plan: { valid: false, errors, needsOpenSacks: false, opens: [] },
      saleLines,
    };
  }

  return {
    plan: {
      valid: true,
      errors: [],
      needsOpenSacks: opens.length > 0,
      opens,
    },
    saleLines,
  };
}

/** UI/checkout preflight. Never writes. */
export async function previewSalePlan(items: SaleLineDraft[]): Promise<CartPlan> {
  return db.transaction("r", WRITE_TABLES, async () => {
    const result = await buildCartPlan(items);
    return result.plan;
  });
}

function allocateDiscount(lines: PreparedLine[], discountCents: number): SaleItem["discountCents"][] {
  const subtotal = lines.reduce((sum, line) => sum + line.grossCents, 0);
  if (discountCents <= 0 || subtotal <= 0) return lines.map(() => 0);
  const discounts = lines.map((line) => Math.floor((discountCents * line.grossCents) / subtotal));
  let remainder = discountCents - discounts.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < lines.length && remainder > 0; i += 1) {
    const capacity = lines[i].grossCents - discounts[i];
    const take = Math.min(remainder, capacity);
    discounts[i] += take;
    remainder -= take;
  }
  return discounts;
}

function validatePayments(
  payments: SalePaymentInput[],
  totalCents: number,
  customerName: string | null,
  cashReceivedCents: number | null | undefined,
): { paidCents: number; creditCents: number; changeCents: number; cashCents: number } {
  if (!payments?.length) throw new DomainError("INVALID_PAYMENT", "Registra al menos un medio de pago.");
  let sum = 0;
  let credit = 0;
  let cash = 0;
  for (const payment of payments) {
    if (!PAYMENT_METHODS.includes(payment.method)) {
      throw new DomainError("INVALID_PAYMENT", "Medio de pago inválido.");
    }
    if (!Number.isInteger(payment.amountCents) || payment.amountCents < 0) {
      throw new DomainError("INVALID_PAYMENT", "Los valores de pago deben ser centavos enteros no negativos.");
    }
    sum += payment.amountCents;
    if (payment.method === "CREDIT") credit += payment.amountCents;
    if (payment.method === "CASH") cash += payment.amountCents;
  }
  if (sum !== totalCents) {
    throw new DomainError(
      "PAYMENT_MISMATCH",
      `Los pagos suman ${(sum / 100).toLocaleString("es-CO")} y el total es ${(totalCents / 100).toLocaleString("es-CO")}.`,
    );
  }
  if (credit > 0 && !customerName) {
    throw new DomainError("CUSTOMER_REQUIRED", "Para una venta a crédito registra el nombre del cliente.");
  }
  const received = cashReceivedCents === null || cashReceivedCents === undefined ? cash : cashReceivedCents;
  if (received < cash) {
    throw new DomainError("INSUFFICIENT_CASH", "El efectivo recibido es menor que el valor en efectivo de la venta.");
  }
  return {
    paidCents: sum - credit,
    creditCents: credit,
    changeCents: received - cash,
    cashCents: cash,
  };
}

/**
 * Create a sale and all of its immutable effects atomically:
 * kardex rows, sack lot consumption, automatic sack openings, payments and drawer movement.
 */
export async function createSale(input: CreateSaleInput, actor: Actor, at?: string): Promise<SaleResult> {
  assertPermission(actor, "pos.sell");
  const createdAt = toIso(at);
  const customerName = input.customerName?.trim() || null;
  const customerPhone = input.customerPhone?.trim() || null;
  const customerDoc = input.customerDoc?.trim() || null;
  const discountCents = input.discountCents ?? 0;

  return db.transaction("rw", WRITE_TABLES, async () => {
    const plan = await buildCartPlan(input.items);
    if (!plan.plan.valid) {
      throw new DomainError(
        "INSUFFICIENT_STOCK",
        plan.plan.errors[0] ?? "No hay stock suficiente para esta venta.",
        plan.plan,
      );
    }
    if (plan.plan.needsOpenSacks && !input.confirmOpenSacks) {
      throw new DomainError(
        "NEEDS_OPEN_CONFIRMATION",
        "Para completar la venta a granel se debe abrir un bulto. Confirma la apertura para continuar.",
        plan.plan,
      );
    }
    if (!Number.isInteger(discountCents) || discountCents < 0) {
      throw new DomainError("INVALID_DISCOUNT", "El descuento debe ser un valor entero no negativo.");
    }

    const session = await db.cashSessions.where("status").equals("OPEN").sortBy("openedAt");
    const cashSession = session[0];
    if (!cashSession) {
      throw new DomainError("NO_CASH_SESSION", "Abre la caja antes de registrar ventas.");
    }

    const subtotalCents = plan.saleLines.reduce((sum, line) => sum + line.grossCents, 0);
    if (discountCents > subtotalCents) {
      throw new DomainError("INVALID_DISCOUNT", "El descuento no puede superar el subtotal.");
    }
    const totalCents = subtotalCents - discountCents;
    if (totalCents <= 0) {
      throw new DomainError("INVALID_TOTAL", "El total de la venta debe ser mayor que cero.");
    }
    const paymentSummary = validatePayments(
      input.payments,
      totalCents,
      customerName,
      input.cashReceivedCents,
    );

    const sequence = await nextCounter("sale");
    const number = documentNumber("V", sequence);
    const saleId = newId();
    const lineDiscounts = allocateDiscount(plan.saleLines, discountCents);

    // Cache product state for this transaction so sequential lines see previous movements.
    const productState = new Map<string, Product>();
    const getProductState = async (productId: string): Promise<Product> => {
      const cached = productState.get(productId);
      if (cached) return cached;
      const loaded = await db.products.get(productId);
      if (!loaded) throw new DomainError("PRODUCT_NOT_FOUND", "El producto ya no existe.");
      productState.set(productId, loaded);
      return loaded;
    };

    // 1) Explicit, auditable sack openings. One APERTURA_BULTO kardex row per sack.
    let openedSacks = 0;
    for (const open of plan.plan.opens) {
      const lot = await db.sackLots.get(open.lotId);
      if (!lot || lot.status !== "SEALED") {
        throw new DomainError("STALE_PLAN", "El inventario cambió mientras se preparaba la venta. Intenta de nuevo.");
      }
      const product = await getProductState(open.productId);
      const result = await openSackLot(lot, product, {
        reason: `Apertura automática para venta ${number} · ${open.presentationName} (${open.weightBase} ${product.baseUnit})`,
        referenceType: "SALE",
        referenceId: saleId,
        actor,
        createdAt,
      });
      productState.set(open.productId, result.product);
      openedSacks += 1;
    }

    // 2) Sell every cart line. Sack lines consume real lots; bulk lines consume loose stock.
    const saleItems: SaleItem[] = [];
    for (const [index, prepared] of plan.saleLines.entries()) {
      const { product: preparedProduct, presentation, draft } = prepared;
      let product = await getProductState(preparedProduct.id);
      let qtyBase: number;

      if (presentation.kind === "SACK") {
        const lots = (await getSealedLots(product.id, presentation.id)).slice(0, draft.quantity);
        if (lots.length < draft.quantity) {
          throw new DomainError("STALE_PLAN", "No hay suficientes bultos cerrados. Intenta de nuevo.");
        }
        for (const lot of lots) {
          const sold: SackLot = {
            ...lot,
            status: "SOLD",
            remainingWeightBase: 0,
            consumedBySaleId: saleId,
          };
          await db.sackLots.put(sold);
          await enqueueRow("sackLots", sold.id, sold as unknown as object, actor, createdAt);
        }
        qtyBase = roundBase(lots.reduce((sum, lot) => sum + lot.weightBase, 0));
        const movement = await appendMovement({
          product,
          type: "VENTA_BULTO",
          qtyBase: -qtyBase,
          sacksDelta: -draft.quantity,
          bulkDelta: 0,
          unitCostBaseCents: product.avgCostBaseCents,
          totalCostCents: -roundMoney(qtyBase * product.avgCostBaseCents),
          avgCostAfterCents: product.avgCostBaseCents,
          referenceType: "SALE",
          referenceId: saleId,
          notes: `Venta ${number} · ${presentation.name} × ${draft.quantity}`,
          actor,
          createdAt,
        });
        product = movement.product;
      } else {
        qtyBase = roundBase(draft.quantity * presentation.factor);
        const movement = await appendMovement({
          product,
          type: "VENTA_GRANEL",
          qtyBase: -qtyBase,
          sacksDelta: 0,
          bulkDelta: -qtyBase,
          unitCostBaseCents: product.avgCostBaseCents,
          totalCostCents: -roundMoney(qtyBase * product.avgCostBaseCents),
          avgCostAfterCents: product.avgCostBaseCents,
          referenceType: "SALE",
          referenceId: saleId,
          notes: `Venta ${number} · ${presentation.name} × ${draft.quantity}`,
          actor,
          createdAt,
        });
        product = movement.product;
      }
      productState.set(product.id, product);

      const grossCents = prepared.grossCents;
      const lineDiscount = lineDiscounts[index] ?? 0;
      const netCents = grossCents - lineDiscount;
      const costCents = roundMoney(qtyBase * product.avgCostBaseCents);
      const profitCents = netCents - costCents;

      saleItems.push({
        id: newId(),
        saleId,
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        presentationId: presentation.id,
        presentationName: presentation.name,
        presentationKind: presentation.kind,
        quantity: draft.quantity,
        factor: presentation.factor,
        unitPriceCents: presentation.salePriceCents,
        grossCents,
        discountCents: lineDiscount,
        netCents,
        qtyBase,
        unitCostBaseCents: product.avgCostBaseCents,
        costCents,
        profitCents,
        marginPercent: netCents > 0 ? (profitCents / netCents) * 100 : null,
      });
    }

    const payments: SalePayment[] = input.payments.map((payment) => ({
      id: newId(),
      saleId,
      method: payment.method,
      amountCents: payment.amountCents,
      reference: payment.reference?.trim() || null,
      createdAt,
    }));

    const sale: Sale = {
      id: saleId,
      number,
      cashSessionId: cashSession.id,
      customerName,
      customerPhone,
      customerDoc,
      subtotalCents,
      discountCents,
      totalCents,
      paidCents: paymentSummary.paidCents,
      creditCents: paymentSummary.creditCents,
      changeCents: paymentSummary.changeCents,
      paymentStatus: paymentSummary.creditCents > 0 ? "CREDIT" : "PAID",
      notes: input.notes?.trim() || null,
      status: "COMPLETED",
      createdBy: actor.id,
      createdByName: actor.name,
      createdAt,
    };

    await db.sales.add(sale);
    await db.saleItems.bulkAdd(saleItems);
    await db.salePayments.bulkAdd(payments);
    await enqueueRow("sales", sale.id, sale as unknown as object, actor, createdAt);
    for (const item of saleItems) {
      await enqueueRow("saleItems", item.id, item as unknown as object, actor, createdAt);
    }
    for (const payment of payments) {
      await enqueueRow("salePayments", payment.id, payment as unknown as object, actor, createdAt);
    }

    if (paymentSummary.cashCents > 0) {
      const movement: CashMovement = {
        id: newId(),
        cashSessionId: cashSession.id,
        type: "SALE",
        amountCents: paymentSummary.cashCents,
        reason: `Venta ${number}${customerName ? ` · ${customerName}` : ""}`,
        referenceId: saleId,
        createdAt,
        createdBy: actor.id,
        createdByName: actor.name,
      };
      await db.cashMovements.add(movement);
      await enqueueRow("cashMovements", movement.id, movement as unknown as object, actor, createdAt);
    }

    await audit(
      actor,
      "SALE_COMPLETED",
      "sale",
      sale.id,
      `${number} · total ${totalCents} centavos · ${openedSacks} bulto(s) abierto(s)`,
      createdAt,
    );

    return { sale, items: saleItems, payments, openedSacks };
  });
}
