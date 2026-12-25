import { db, WRITE_TABLES } from "@/lib/db/db";
import { DomainError } from "./errors";
import { documentNumber, newId, toIso } from "./ids";
import { appendMovement, weightedAverageCost } from "./ledger";
import { nextCounter } from "./meta";
import { roundBase, roundMoney } from "./money";
import { audit, enqueueRow } from "./outbox";
import { assertPermission } from "./permissions";
import type {
  Actor,
  CashMovement,
  PaymentMethod,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  Receipt,
  ReceiptItem,
  SackLot,
  SupplierInvoice,
} from "./types";

export interface PurchaseOrderLineInput {
  productId: string;
  sackPresentationId?: string | null;
  sacks?: number;
  bulkBase?: number;
  unitCostBaseCents: number;
  notes?: string | null;
}

export interface CreatePurchaseOrderInput {
  supplierId: string;
  expectedDate?: string | null;
  notes?: string | null;
  lines: PurchaseOrderLineInput[];
}

export interface ReceiveLineInput {
  orderItemId?: string | null;
  productId: string;
  sackPresentationId?: string | null;
  kind?: "ORDERED" | "EXTRA";
  closedSacks?: number;
  actualWeightPerSackBase?: number | null;
  damagedSacks?: number;
  damagedWeightBase?: number;
  bulkBase?: number;
  unitCostBaseCents?: number | null;
  /** When present (OCR), the invoice line total wins over unitCost × quantity. */
  lineTotalCents?: number | null;
  notes?: string | null;
}

export interface ReceiveShipmentInput {
  orderId?: string | null;
  supplierId: string;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  invoiceTotalCents?: number | null;
  notes?: string | null;
  attachmentId?: string | null;
  attachmentName?: string | null;
  source?: "ORDER" | "OCR" | "MANUAL";
  receivedAt?: string;
  lines: ReceiveLineInput[];
}

export interface ReceiveResult {
  receipt: Receipt;
  items: ReceiptItem[];
  invoice: SupplierInvoice;
  order: PurchaseOrder | null;
}

export interface PaymentResult {
  invoice: SupplierInvoice;
  cashMovement: CashMovement | null;
}

function safeIso(value: string | number | Date | null | undefined, fallback?: string): string {
  if (!value) return fallback ?? new Date().toISOString();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new DomainError("INVALID_DATE", "Una de las fechas ingresadas no es válida.");
  }
  return date.toISOString();
}

function requireNonNegativeNumber(value: number | undefined, field: string): number {
  const amount = value ?? 0;
  if (!Number.isFinite(amount) || amount < 0) {
    throw new DomainError("INVALID_INPUT", `${field} debe ser un número mayor o igual a cero.`);
  }
  return amount;
}

function requireNonNegativeInteger(value: number | undefined, field: string): number {
  const amount = value ?? 0;
  if (!Number.isInteger(amount) || amount < 0) {
    throw new DomainError("INVALID_INPUT", `${field} debe ser un entero mayor o igual a cero.`);
  }
  return amount;
}

export async function createPurchaseOrder(
  input: CreatePurchaseOrderInput,
  actor: Actor,
  at?: string,
): Promise<{ order: PurchaseOrder; items: PurchaseOrderItem[] }> {
  assertPermission(actor, "orders.manage");
  const createdAt = toIso(at);
  if (!input.lines?.length) throw new DomainError("INVALID_ORDER", "Agrega al menos un producto al pedido.");

  return db.transaction("rw", WRITE_TABLES, async () => {
    const supplier = await db.suppliers.get(input.supplierId);
    if (!supplier) throw new DomainError("SUPPLIER_NOT_FOUND", "Selecciona un proveedor válido.");

    const orderId = newId();
    const items: PurchaseOrderItem[] = [];
    let totalCents = 0;

    for (const [lineIndex, line] of input.lines.entries()) {
      const product = await db.products.get(line.productId);
      if (!product || !product.active || product.deletedAt) {
        throw new DomainError("PRODUCT_NOT_FOUND", "Uno de los productos del pedido no está disponible.");
      }
      const sacks = requireNonNegativeInteger(line.sacks, "Los bultos");
      const bulkBase = roundBase(requireNonNegativeNumber(line.bulkBase, "El granel"));
      if (!Number.isFinite(line.unitCostBaseCents) || line.unitCostBaseCents < 0) {
        throw new DomainError("INVALID_COST", "El costo por unidad base no puede ser negativo.");
      }
      if (sacks === 0 && bulkBase <= 0) continue;

      let sackPresentation = null;
      if (sacks > 0) {
        if (!line.sackPresentationId) {
          throw new DomainError("PRESENTATION_REQUIRED", `Selecciona la presentación de bulto para ${product.name}.`);
        }
        sackPresentation = await db.presentations.get(line.sackPresentationId);
        if (!sackPresentation || sackPresentation.productId !== product.id || sackPresentation.kind !== "SACK") {
          throw new DomainError("INVALID_PRESENTATION", "La presentación seleccionada no es un bulto del producto.");
        }
      }

      const sackFactor = sackPresentation?.factor ?? null;
      const requestedBase = roundBase((sackFactor ? sacks * sackFactor : 0) + bulkBase);
      const lineTotal = roundMoney(requestedBase * line.unitCostBaseCents);
      totalCents += lineTotal;
      items.push({
        id: newId(),
        orderId,
        productId: product.id,
        productName: product.name,
        sackPresentationId: sackPresentation?.id ?? null,
        sackPresentationName: sackPresentation?.name ?? null,
        sackFactor,
        sacks,
        bulkBase,
        requestedBase,
        unitCostBaseCents: line.unitCostBaseCents,
        totalCents: lineTotal,
        notes: line.notes?.trim() || null,
        sortOrder: lineIndex,
        receivedSacks: 0,
        receivedBulkBase: 0,
        receivedBase: 0,
      });
    }

    if (items.length === 0) throw new DomainError("INVALID_ORDER", "Agrega cantidades mayores que cero.");
    const sequence = await nextCounter("purchaseOrder");
    const number = documentNumber("PED", sequence);
    const order: PurchaseOrder = {
      id: orderId,
      number,
      supplierId: supplier.id,
      supplierName: supplier.name,
      status: "DRAFT",
      orderDate: createdAt,
      expectedDate: input.expectedDate ? safeIso(input.expectedDate) : null,
      notes: input.notes?.trim() || null,
      totalCents,
      createdBy: actor.id,
      createdByName: actor.name,
      createdAt,
      updatedAt: createdAt,
      sentAt: null,
      closedAt: null,
      closedBy: null,
      version: 1,
    };

    await db.purchaseOrders.add(order);
    await db.purchaseOrderItems.bulkAdd(items);
    await enqueueRow("purchaseOrders", order.id, order as unknown as object, actor, createdAt);
    for (const item of items) {
      await enqueueRow("purchaseOrderItems", item.id, item as unknown as object, actor, createdAt);
    }
    await audit(actor, "PURCHASE_ORDER_CREATED", "purchaseOrder", order.id, `${number} · ${supplier.name}`, createdAt);
    return { order, items };
  });
}

export async function sendPurchaseOrder(orderId: string, actor: Actor): Promise<PurchaseOrder> {
  assertPermission(actor, "orders.manage");
  const now = new Date().toISOString();
  return db.transaction("rw", WRITE_TABLES, async () => {
    const order = await db.purchaseOrders.get(orderId);
    if (!order) throw new DomainError("ORDER_NOT_FOUND", "El pedido no existe.");
    if (order.status !== "DRAFT") throw new DomainError("ORDER_STATE", "Solo se puede enviar un pedido en borrador.");
    const updated: PurchaseOrder = { ...order, status: "SENT", sentAt: now, updatedAt: now, version: order.version + 1 };
    await db.purchaseOrders.put(updated);
    await enqueueRow("purchaseOrders", updated.id, updated as unknown as object, actor, now);
    await audit(actor, "PURCHASE_ORDER_SENT", "purchaseOrder", updated.id, updated.number, now);
    return updated;
  });
}

export async function closePurchaseOrder(orderId: string, actor: Actor): Promise<PurchaseOrder> {
  assertPermission(actor, "orders.manage");
  const now = new Date().toISOString();
  return db.transaction("rw", WRITE_TABLES, async () => {
    const order = await db.purchaseOrders.get(orderId);
    if (!order) throw new DomainError("ORDER_NOT_FOUND", "El pedido no existe.");
    if (order.status !== "RECEIVED" && order.status !== "PARTIALLY_RECEIVED") {
      throw new DomainError("ORDER_STATE", "Solo se puede cerrar un pedido recibido o parcial.");
    }
    const updated: PurchaseOrder = {
      ...order,
      status: "CLOSED",
      closedAt: now,
      closedBy: actor.id,
      updatedAt: now,
      version: order.version + 1,
    };
    await db.purchaseOrders.put(updated);
    await enqueueRow("purchaseOrders", updated.id, updated as unknown as object, actor, now);
    await audit(
      actor,
      "PURCHASE_ORDER_CLOSED",
      "purchaseOrder",
      updated.id,
      `${updated.number} · ${order.status === "PARTIALLY_RECEIVED" ? "cerrado con diferencias" : "recibido completo"}`,
      now,
    );
    return updated;
  });
}

/**
 * Receipt (CMR) / OCR confirmation.
 *
 * Handles ordered quantities, damaged sacks converted to loose product, real sack weights,
 * extra unordered items, inventory valuation, kardex, supplier invoice and order status.
 * Every line is idempotent at the row level because IDs are generated client-side.
 */
export async function receiveShipment(
  input: ReceiveShipmentInput,
  actor: Actor,
  at?: string,
): Promise<ReceiveResult> {
  assertPermission(actor, "receipts.manage");
  if (!input.lines?.length) throw new DomainError("INVALID_RECEIPT", "Agrega al menos una línea de recepción.");
  const createdAt = toIso(at);
  const receivedAt = safeIso(input.receivedAt, createdAt);

  return db.transaction("rw", WRITE_TABLES, async () => {
    const supplier = await db.suppliers.get(input.supplierId);
    if (!supplier) throw new DomainError("SUPPLIER_NOT_FOUND", "Selecciona un proveedor válido.");

    let order: PurchaseOrder | null = null;
    const orderItems = new Map<string, PurchaseOrderItem>();
    if (input.orderId) {
      order = (await db.purchaseOrders.get(input.orderId)) ?? null;
      if (!order) throw new DomainError("ORDER_NOT_FOUND", "El pedido no existe.");
      if (order.supplierId !== supplier.id) {
        throw new DomainError("SUPPLIER_MISMATCH", "El proveedor de la recepción no coincide con el del pedido.");
      }
      if (order.status === "DRAFT") {
        throw new DomainError("ORDER_STATE", "Envía el pedido al proveedor antes de registrar la recepción.");
      }
      if (order.status === "CLOSED" || order.status === "CANCELLED") {
        throw new DomainError("ORDER_STATE", "El pedido ya está cerrado o cancelado.");
      }
      const items = await db.purchaseOrderItems.where("orderId").equals(order.id).toArray();
      items.forEach((item) => orderItems.set(item.id, item));
    }

    const sequence = await nextCounter("receipt");
    const receiptNumber = documentNumber("REC", sequence);
    const receiptId = newId();
    const receiptItems: ReceiptItem[] = [];
    const productState = new Map<string, Product>();
    let inventoryValueCents = 0;

    const loadProduct = async (productId: string): Promise<Product> => {
      const cached = productState.get(productId);
      if (cached) return cached;
      const loaded = await db.products.get(productId);
      if (!loaded) throw new DomainError("PRODUCT_NOT_FOUND", "Uno de los productos no existe.");
      productState.set(productId, loaded);
      return loaded;
    };

    for (const raw of input.lines) {
      const product = await loadProduct(raw.productId);
      const isOrdered = Boolean(raw.orderItemId);
      const kind: "ORDERED" | "EXTRA" = isOrdered ? "ORDERED" : "EXTRA";
      if (raw.kind === "ORDERED" && !raw.orderItemId) {
        throw new DomainError("INVALID_RECEIPT", "Una línea marcada como pedida no tiene ítem de pedido.");
      }
      if (kind === "ORDERED" && !order) {
        throw new DomainError("INVALID_RECEIPT", "No se puede recibir un ítem pedido sin un pedido asociado.");
      }

      let orderItem: PurchaseOrderItem | null = null;
      if (kind === "ORDERED" && raw.orderItemId) {
        orderItem = orderItems.get(raw.orderItemId) ?? null;
        if (!orderItem) throw new DomainError("ORDER_ITEM_NOT_FOUND", "El ítem del pedido no existe.");
        if (orderItem.productId !== product.id) {
          throw new DomainError("PRODUCT_MISMATCH", "El producto recibido no coincide con el ítem del pedido.");
        }
      }

      const closedSacks = requireNonNegativeInteger(raw.closedSacks, "Los bultos recibidos");
      const damagedSacks = requireNonNegativeInteger(raw.damagedSacks, "Los bultos dañados");
      const damagedWeightBase = roundBase(requireNonNegativeNumber(raw.damagedWeightBase, "El peso dañado"));
      const bulkBase = roundBase(requireNonNegativeNumber(raw.bulkBase, "El granel recibido"));

      let sackPresentationId = raw.sackPresentationId ?? orderItem?.sackPresentationId ?? null;
      if (kind === "ORDERED" && orderItem?.sackPresentationId && raw.sackPresentationId) {
        if (raw.sackPresentationId !== orderItem.sackPresentationId && closedSacks > 0) {
          throw new DomainError(
            "PRESENTATION_MISMATCH",
            "La presentación de bulto recibida no coincide con la pedida.",
          );
        }
      }

      let presentation = sackPresentationId ? await db.presentations.get(sackPresentationId) : null;
      if (closedSacks > 0) {
        if (!presentation || presentation.kind !== "SACK" || presentation.productId !== product.id) {
          throw new DomainError("PRESENTATION_REQUIRED", `Selecciona una presentación de bulto válida para ${product.name}.`);
        }
        sackPresentationId = presentation.id;
      } else if (presentation && (presentation.kind !== "SACK" || presentation.productId !== product.id)) {
        presentation = null;
        sackPresentationId = null;
      }

      const actualWeightPerSack = roundBase(
        raw.actualWeightPerSackBase && raw.actualWeightPerSackBase > 0
          ? raw.actualWeightPerSackBase
          : (presentation?.factor ?? product.sackWeightNominal ?? 0),
      );

      if (closedSacks > 0 && actualWeightPerSack <= 0) {
        throw new DomainError("INVALID_WEIGHT", "Ingresa el peso real por bulto para los bultos cerrados.");
      }
      if (damagedSacks > 0 && damagedWeightBase <= 0) {
        throw new DomainError("INVALID_WEIGHT", "Ingresa el peso total de los bultos dañados convertidos a granel.");
      }

      const totalBase = roundBase(closedSacks * actualWeightPerSack + damagedWeightBase + bulkBase);
      if (totalBase <= 0) {
        // Ordered lines with nothing received are expected in a partial CMR; ignore them.
        continue;
      }

      let unitCostBaseCents: number;
      let lineTotalCents: number;
      if (raw.lineTotalCents !== null && raw.lineTotalCents !== undefined) {
        lineTotalCents = roundMoney(raw.lineTotalCents);
        if (!Number.isFinite(lineTotalCents) || lineTotalCents < 0) {
          throw new DomainError("INVALID_COST", "El total de la línea no puede ser negativo.");
        }
        unitCostBaseCents = roundMoney(lineTotalCents) / totalBase;
      } else {
        const cost = raw.unitCostBaseCents ?? orderItem?.unitCostBaseCents;
        if (cost === null || cost === undefined || !Number.isFinite(cost) || cost < 0) {
          throw new DomainError("INVALID_COST", `Ingresa el costo por ${product.baseUnit} para ${product.name}.`);
        }
        unitCostBaseCents = cost;
        lineTotalCents = roundMoney(totalBase * cost);
      }

      // A damaged sack never becomes a sealed lot: its real weight goes straight to bulk.
      const bulkReceivedBase = roundBase(damagedWeightBase + bulkBase);
      const lotIds: string[] = [];
      if (closedSacks > 0 && sackPresentationId) {
        const lots: SackLot[] = [];
        for (let i = 0; i < closedSacks; i += 1) {
          const lot: SackLot = {
            id: newId(),
            productId: product.id,
            presentationId: sackPresentationId,
            weightBase: actualWeightPerSack,
            remainingWeightBase: actualWeightPerSack,
            unitCostBaseCents,
            receivedAt,
            receiptId,
            status: "SEALED",
            createdAt,
          };
          lots.push(lot);
          lotIds.push(lot.id);
        }
        await db.sackLots.bulkAdd(lots);
        for (const lot of lots) await enqueueRow("sackLots", lot.id, lot as unknown as object, actor, createdAt);
      }

      const oldBase = roundBase(product.stockClosedBase + product.stockBulkBase);
      const newAvg = weightedAverageCost(oldBase, product.avgCostBaseCents, totalBase, unitCostBaseCents);

      const damagedNote =
        damagedSacks > 0
          ? ` · ${damagedSacks} bulto(s) dañado(s) convertido(s) a granel (${damagedWeightBase} ${product.baseUnit})`
          : "";
      const movement = await appendMovement({
        product,
        type: "RECEPCION",
        qtyBase: totalBase,
        sacksDelta: closedSacks,
        bulkDelta: bulkReceivedBase,
        unitCostBaseCents,
        totalCostCents: lineTotalCents,
        avgCostAfterCents: newAvg,
        referenceType: "RECEIPT",
        referenceId: receiptId,
        notes: `${receiptNumber}${raw.notes ? ` · ${raw.notes}` : ""}${damagedNote}`,
        actor,
        createdAt,
      });
      productState.set(product.id, movement.product);

      let expectedBase: number | null = null;
      if (orderItem) {
        expectedBase = orderItem.requestedBase;
        orderItem = {
          ...orderItem,
          receivedSacks: orderItem.receivedSacks + closedSacks,
          receivedBulkBase: roundBase(orderItem.receivedBulkBase + bulkReceivedBase),
          receivedBase: roundBase(orderItem.receivedBase + totalBase),
        };
        orderItems.set(orderItem.id, orderItem);
      }

      receiptItems.push({
        id: newId(),
        receiptId,
        orderItemId: orderItem?.id ?? null,
        kind,
        productId: product.id,
        productName: product.name,
        sackPresentationId,
        sackPresentationName: presentation?.name ?? null,
        expectedBase,
        closedSacks,
        actualWeightPerSackBase: actualWeightPerSack,
        damagedSacks,
        damagedWeightBase,
        bulkBase,
        totalBase,
        unitCostBaseCents,
        totalCents: lineTotalCents,
        notes: raw.notes?.trim() || null,
      });
      inventoryValueCents += lineTotalCents;
    }

    if (receiptItems.length === 0) {
      throw new DomainError("INVALID_RECEIPT", "No hay cantidades recibidas para registrar.");
    }

    const invoiceNumber = input.invoiceNumber?.trim() || `S/F-${receiptNumber}`;
    const invoiceDate = safeIso(input.invoiceDate, receivedAt);
    const dueDate = input.dueDate ? safeIso(input.dueDate) : null;
    let invoiceTotalCents = input.invoiceTotalCents ?? inventoryValueCents;
    if (!Number.isFinite(invoiceTotalCents) || invoiceTotalCents < 0) {
      throw new DomainError("INVALID_TOTAL", "El total de la factura no puede ser negativo.");
    }
    invoiceTotalCents = roundMoney(invoiceTotalCents);

    const receipt: Receipt = {
      id: receiptId,
      number: receiptNumber,
      orderId: order?.id ?? null,
      supplierId: supplier.id,
      supplierName: supplier.name,
      invoiceNumber,
      invoiceDate,
      dueDate,
      receivedAt,
      notes: input.notes?.trim() || null,
      attachmentId: input.attachmentId ?? null,
      attachmentName: input.attachmentName ?? null,
      source: input.source ?? (order ? "ORDER" : "MANUAL"),
      inventoryValueCents,
      invoiceTotalCents,
      createdBy: actor.id,
      createdByName: actor.name,
      createdAt,
    };

    const invoice: SupplierInvoice = {
      id: newId(),
      number: invoiceNumber,
      supplierId: supplier.id,
      supplierName: supplier.name,
      orderId: order?.id ?? null,
      receiptId,
      invoiceDate,
      dueDate,
      totalCents: invoiceTotalCents,
      paidCents: 0,
      status: "PENDING",
      attachmentId: input.attachmentId ?? null,
      notes:
        invoiceTotalCents !== inventoryValueCents
          ? `Factura ${invoiceTotalCents} vs. valor de inventario ${inventoryValueCents} (diferencia ${invoiceTotalCents - inventoryValueCents}).`
          : null,
      createdAt,
      updatedAt: createdAt,
    };

    await db.receipts.add(receipt);
    await db.receiptItems.bulkAdd(receiptItems);
    await db.supplierInvoices.add(invoice);
    await enqueueRow("receipts", receipt.id, receipt as unknown as object, actor, createdAt);
    for (const item of receiptItems) {
      await enqueueRow("receiptItems", item.id, item as unknown as object, actor, createdAt);
    }
    await enqueueRow("supplierInvoices", invoice.id, invoice as unknown as object, actor, createdAt);

    let updatedOrder = order;
    if (order) {
      const allItems = Array.from(orderItems.values());
      // Persist cumulative received quantities for every touched order item.
      const touched = new Set(receiptItems.map((item) => item.orderItemId).filter(Boolean) as string[]);
      for (const id of touched) {
        const item = orderItems.get(id);
        if (item) await enqueueRow("purchaseOrderItems", item.id, item as unknown as object, actor, createdAt);
      }

      const allReceived =
        allItems.length > 0 &&
        allItems.every((item) => item.receivedBase + 0.000001 >= item.requestedBase);
      const anyReceived = allItems.some((item) => item.receivedBase > 0.000001);
      let status = order.status;
      if (allReceived) status = "RECEIVED";
      else if (anyReceived) status = "PARTIALLY_RECEIVED";

      updatedOrder = { ...order, status, updatedAt: createdAt, version: order.version + 1 };
      await db.purchaseOrders.put(updatedOrder);
      for (const item of allItems) {
        await db.purchaseOrderItems.put(item);
      }
      await enqueueRow("purchaseOrders", updatedOrder.id, updatedOrder as unknown as object, actor, createdAt);
    }

    await audit(
      actor,
      "GOODS_RECEIVED",
      "receipt",
      receipt.id,
      `${receiptNumber} · ${supplier.name} · ${invoiceTotalCents} centavos${order ? ` · pedido ${order.number}` : ""}`,
      createdAt,
    );

    return { receipt, items: receiptItems, invoice, order: updatedOrder };
  });
}

export async function receiveOrder(
  orderId: string,
  input: Omit<ReceiveShipmentInput, "orderId">,
  actor: Actor,
  at?: string,
): Promise<ReceiveResult> {
  const order = await db.purchaseOrders.get(orderId);
  if (!order) throw new DomainError("ORDER_NOT_FOUND", "El pedido no existe.");
  return receiveShipment({ ...input, orderId, supplierId: input.supplierId || order.supplierId }, actor, at);
}

export async function registerSupplierPayment(
  invoiceId: string,
  input: { amountCents: number; method: Extract<PaymentMethod, "CASH" | "TRANSFER">; reference?: string | null },
  actor: Actor,
  at?: string,
): Promise<PaymentResult> {
  assertPermission(actor, "payments.manage");
  const createdAt = toIso(at);
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new DomainError("INVALID_PAYMENT", "El valor del pago debe ser mayor que cero.");
  }
  if (input.method !== "CASH" && input.method !== "TRANSFER") {
    throw new DomainError("INVALID_PAYMENT", "El pago a proveedor debe ser en efectivo o transferencia.");
  }

  return db.transaction("rw", WRITE_TABLES, async () => {
    const invoice = await db.supplierInvoices.get(invoiceId);
    if (!invoice) throw new DomainError("INVOICE_NOT_FOUND", "La factura no existe.");
    const balance = invoice.totalCents - invoice.paidCents;
    if (input.amountCents > balance) {
      throw new DomainError("PAYMENT_EXCEEDS_BALANCE", "El pago supera el saldo pendiente de la factura.");
    }

    let cashMovement: CashMovement | null = null;
    if (input.method === "CASH") {
      const sessions = await db.cashSessions.where("status").equals("OPEN").sortBy("openedAt");
      const session = sessions[0];
      if (!session) throw new DomainError("NO_CASH_SESSION", "Abre la caja para registrar un pago en efectivo.");
      cashMovement = {
        id: newId(),
        cashSessionId: session.id,
        type: "CASH_OUT",
        amountCents: -input.amountCents,
        reason: `Pago factura ${invoice.number} · ${invoice.supplierName}`,
        referenceId: invoice.id,
        createdAt,
        createdBy: actor.id,
        createdByName: actor.name,
      };
      await db.cashMovements.add(cashMovement);
      await enqueueRow("cashMovements", cashMovement.id, cashMovement as unknown as object, actor, createdAt);
    }

    const paidCents = invoice.paidCents + input.amountCents;
    const updated: SupplierInvoice = {
      ...invoice,
      paidCents,
      status: paidCents >= invoice.totalCents ? "PAID" : "PARTIAL",
      updatedAt: createdAt,
    };
    await db.supplierInvoices.put(updated);
    await enqueueRow("supplierInvoices", updated.id, updated as unknown as object, actor, createdAt);
    await audit(
      actor,
      "SUPPLIER_PAYMENT",
      "supplierInvoice",
      updated.id,
      `${invoice.number} · ${input.method} · ${input.amountCents} centavos`,
      createdAt,
    );
    return { invoice: updated, cashMovement };
  });
}
