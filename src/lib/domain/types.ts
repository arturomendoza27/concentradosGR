/**
 * Domain types.
 *
 * Conventions:
 * - Money is stored as integer cents, except average/unit costs where fractional cents
 *   are allowed to preserve the weighted-average calculation.
 * - Quantities are stored in the product's base unit (kg, lb or unit), with up to six
 *   decimals. UI input is rounded to three decimals for weight.
 * - "Sack" (bulto) means a closed bag. "Bulk" (granel) means loose product sold by weight.
 *   A sack presentation has a nominal factor; each physical sack lot stores its real weight.
 */

export type Role = "ADMIN" | "CASHIER" | "WAREHOUSE";
export type BaseUnit = "kg" | "lb" | "unit";
export type PresentationKind = "SACK" | "BULK";

export type MovementType =
  | "RECEPCION"
  | "VENTA_BULTO"
  | "VENTA_GRANEL"
  | "APERTURA_BULTO"
  | "AJUSTE_POSITIVO"
  | "AJUSTE_NEGATIVO"
  | "MERMA_GRANEL"
  | "DEVOLUCION";

export type OrderStatus =
  | "DRAFT"
  | "SENT"
  | "PARTIALLY_RECEIVED"
  | "RECEIVED"
  | "CLOSED"
  | "CANCELLED";

export type PaymentMethod = "CASH" | "TRANSFER" | "CREDIT";
export type SaleStatus = "COMPLETED";
export type CashSessionStatus = "OPEN" | "CLOSED";
export type CashMovementType = "SALE" | "CASH_IN" | "CASH_OUT";
export type SupplierInvoiceStatus = "PENDING" | "PARTIAL" | "PAID";

export interface Actor {
  id: string;
  name: string;
  role: Role;
  deviceId: string;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode?: string | null;
  categoryId: string;
  /** Physical location in the store (aisle, shelf, warehouse). */
  location?: string | null;
  baseUnit: BaseUnit;
  /** Default nominal sack weight. Authoritative weight lives on each sack presentation/lot. */
  sackWeightNominal: number | null;
  /** Cached projection of the ledger: number of intact sacks. */
  stockSacksClosed: number;
  /** Cached projection: real kg (base units) contained in intact sacks. */
  stockClosedBase: number;
  /** Cached projection: loose kg (base units). */
  stockBulkBase: number;
  minStockBase: number;
  /** Weighted average cost per base unit, in cents (fractional cents allowed). */
  avgCostBaseCents: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface Presentation {
  id: string;
  productId: string;
  kind: PresentationKind;
  name: string;
  /** Base units contained in one sale unit. SACK: nominal bag weight. BULK: kg/lb/unit. */
  factor: number;
  salePriceCents: number;
  /** Markup on cost (%) used to derive salePriceCents. Null when price is manual. */
  markupPercent: number | null;
  isDefault: boolean;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface SackLot {
  id: string;
  productId: string;
  presentationId: string;
  /** Real weight at reception, in base units. */
  weightBase: number;
  remainingWeightBase: number;
  /** Acquisition cost per base unit at reception, in cents. */
  unitCostBaseCents: number;
  receivedAt: string;
  receiptId?: string | null;
  status: "SEALED" | "OPENED" | "SOLD" | "CONSUMED";
  createdAt: string;
  openedAt?: string | null;
  consumedBySaleId?: string | null;
}

export interface KardexMovement {
  id: string;
  /** Monotonic local sequence used to order movements created in the same millisecond. */
  sequence: number;
  productId: string;
  type: MovementType;
  /** Signed quantity in base units. Opening a sack has qtyBase = 0. */
  qtyBase: number;
  /** Signed number of intact sacks affected. */
  sacksDelta: number;
  /** Signed loose base units affected. */
  bulkDelta: number;
  /** Cost of this movement per base unit (purchase cost, average cost or 0). */
  unitCostBaseCents: number;
  /** Signed value of the movement. Positive = entry, negative = exit. */
  totalCostCents: number;
  /** Weighted-average cost immediately after this movement. */
  avgCostAfterCents: number;
  balanceSacksClosed: number;
  balanceClosedBase: number;
  balanceBulkBase: number;
  balanceTotalBase: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  userId: string;
  userName: string;
  createdAt: string;
}

export interface SaleLineDraft {
  productId: string;
  presentationId: string;
  quantity: number;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  productName: string;
  sku: string;
  presentationId: string;
  presentationName: string;
  presentationKind: PresentationKind;
  /** Sacks (integer) or bulk presentation units (kg, lb, ...). */
  quantity: number;
  factor: number;
  unitPriceCents: number;
  grossCents: number;
  discountCents: number;
  netCents: number;
  /** Base quantity actually removed from inventory (real sack weights for SACK lines). */
  qtyBase: number;
  /** Weighted average cost per base unit at the moment of sale. */
  unitCostBaseCents: number;
  costCents: number;
  profitCents: number;
  marginPercent: number | null;
}

export interface SalePayment {
  id: string;
  saleId: string;
  method: PaymentMethod;
  amountCents: number;
  reference?: string | null;
  createdAt: string;
}

export interface Sale {
  id: string;
  number: string;
  cashSessionId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  customerDoc?: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paidCents: number;
  creditCents: number;
  changeCents: number;
  paymentStatus: "PAID" | "CREDIT";
  notes?: string | null;
  status: SaleStatus;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface CashSession {
  id: string;
  number: string;
  status: CashSessionStatus;
  openedAt: string;
  openedBy: string;
  openedByName: string;
  openingFloatCents: number;
  notes?: string | null;
  closedAt?: string | null;
  closedBy?: string | null;
  closedByName?: string | null;
  expectedCashCents?: number | null;
  countedCashCents?: number | null;
  differenceCents?: number | null;
  closeNotes?: string | null;
}

export interface CashMovement {
  id: string;
  cashSessionId: string;
  type: CashMovementType;
  /** Signed effect on the drawer: positive = in, negative = out. */
  amountCents: number;
  reason?: string | null;
  referenceId?: string | null;
  createdAt: string;
  createdBy: string;
  createdByName: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderItem {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  sackPresentationId?: string | null;
  sackPresentationName?: string | null;
  /** Nominal factor of the ordered sack presentation at the time of the order. */
  sackFactor?: number | null;
  sacks: number;
  bulkBase: number;
  requestedBase: number;
  unitCostBaseCents: number;
  totalCents: number;
  notes?: string | null;
  sortOrder: number;
  receivedSacks: number;
  receivedBulkBase: number;
  receivedBase: number;
}

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  status: OrderStatus;
  orderDate: string;
  expectedDate?: string | null;
  notes?: string | null;
  totalCents: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  sentAt?: string | null;
  closedAt?: string | null;
  closedBy?: string | null;
  version: number;
}

export interface ReceiptItem {
  id: string;
  receiptId: string;
  orderItemId?: string | null;
  kind: "ORDERED" | "EXTRA";
  productId: string;
  productName: string;
  sackPresentationId?: string | null;
  sackPresentationName?: string | null;
  expectedBase?: number | null;
  closedSacks: number;
  actualWeightPerSackBase: number;
  damagedSacks: number;
  damagedWeightBase: number;
  bulkBase: number;
  totalBase: number;
  unitCostBaseCents: number;
  totalCents: number;
  notes?: string | null;
}

export interface Receipt {
  id: string;
  number: string;
  orderId?: string | null;
  supplierId: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string | null;
  receivedAt: string;
  notes?: string | null;
  attachmentId?: string | null;
  attachmentName?: string | null;
  source: "ORDER" | "OCR" | "MANUAL";
  /** Inventory value capitalized from the received lines. */
  inventoryValueCents: number;
  /** Accounts-payable amount taken from the supplier invoice (or inventory value if omitted). */
  invoiceTotalCents: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface SupplierInvoice {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  orderId?: string | null;
  receiptId?: string | null;
  invoiceDate: string;
  dueDate?: string | null;
  totalCents: number;
  paidCents: number;
  status: SupplierInvoiceStatus;
  attachmentId?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  blob: Blob;
  createdAt: string;
  uploaded: boolean;
  storagePath?: string | null;
}

export type SyncTable =
  | "categories"
  | "suppliers"
  | "products"
  | "presentations"
  | "sackLots"
  | "kardexMovements"
  | "sales"
  | "saleItems"
  | "salePayments"
  | "cashSessions"
  | "cashMovements"
  | "purchaseOrders"
  | "purchaseOrderItems"
  | "receipts"
  | "receiptItems"
  | "supplierInvoices"
  | "auditLogs";

export interface OutboxEntry {
  id: string;
  table: SyncTable;
  rowId: string;
  operation: "upsert";
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  nextAttemptAt: string;
  status: "PENDING" | "SYNCED" | "ERROR";
  lastError?: string | null;
  deviceId: string;
}

export interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  actorId: string;
  actorName: string;
  role: Role;
  details: string;
  createdAt: string;
  deviceId: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface BusinessSettings {
  name: string;
  slogan: string;
  taxId: string;
  address: string;
  city: string;
  phone: string;
  whatsapp: string;
  email: string;
  currency: string;
  locale: string;
  logoDataUrl?: string | null;
  ticketFooter: string;
}

export interface SaleResult {
  sale: Sale;
  items: SaleItem[];
  payments: SalePayment[];
  openedSacks: number;
}

export interface CartPlanOpen {
  lotId: string;
  productId: string;
  productName: string;
  presentationId: string;
  presentationName: string;
  weightBase: number;
  baseUnit: BaseUnit;
}

export interface CartPlan {
  valid: boolean;
  errors: string[];
  needsOpenSacks: boolean;
  opens: CartPlanOpen[];
}

export interface BulkLimitProjection {
  bytes: number;
  files: number;
}
