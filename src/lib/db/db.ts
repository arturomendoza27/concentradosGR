import Dexie, { type Table } from "dexie";
import type {
  Attachment,
  AuditLog,
  CashMovement,
  CashSession,
  Category,
  KardexMovement,
  MetaRow,
  OutboxEntry,
  Presentation,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  Receipt,
  ReceiptItem,
  SackLot,
  Sale,
  SaleItem,
  SalePayment,
  Supplier,
  SupplierInvoice,
} from "@/lib/domain/types";
import type { Contact, WhatsAppLog, WhatsAppQueueItem } from "@/lib/whatsapp/types";

/**
 * Local-first database. IndexedDB is the source of truth while offline; the outbox
 * (not the tables themselves) is the unit of synchronization.
 */
export class AppDatabase extends Dexie {
  meta!: Table<MetaRow, string>;
  categories!: Table<Category, string>;
  suppliers!: Table<Supplier, string>;
  products!: Table<Product, string>;
  presentations!: Table<Presentation, string>;
  sackLots!: Table<SackLot, string>;
  kardexMovements!: Table<KardexMovement, string>;
  sales!: Table<Sale, string>;
  saleItems!: Table<SaleItem, string>;
  salePayments!: Table<SalePayment, string>;
  cashSessions!: Table<CashSession, string>;
  cashMovements!: Table<CashMovement, string>;
  purchaseOrders!: Table<PurchaseOrder, string>;
  purchaseOrderItems!: Table<PurchaseOrderItem, string>;
  receipts!: Table<Receipt, string>;
  receiptItems!: Table<ReceiptItem, string>;
  supplierInvoices!: Table<SupplierInvoice, string>;
  attachments!: Table<Attachment, string>;
  outbox!: Table<OutboxEntry, string>;
  auditLogs!: Table<AuditLog, string>;
  contacts!: Table<Contact, string>;
  whatsappQueue!: Table<WhatsAppQueueItem, string>;
  whatsappLogs!: Table<WhatsAppLog, string>;

  constructor() {
    super("concentradosgr");
    this.version(1).stores({
      meta: "key",
      categories: "id, name",
      suppliers: "id, name, active",
      products: "id, sku, barcode, categoryId, name, active, updatedAt",
      presentations: "id, productId, kind, [productId+kind], sortOrder",
      sackLots:
        "id, productId, presentationId, status, receivedAt, receiptId, [productId+status], [productId+presentationId+status], [productId+status+receivedAt]",
      kardexMovements: "id, sequence, productId, type, createdAt, referenceId, [productId+createdAt], [productId+sequence]",
      sales: "id, number, cashSessionId, createdAt, paymentStatus, [createdAt+cashSessionId]",
      saleItems: "id, saleId, productId, presentationKind, presentationId, [saleId+presentationKind]",
      salePayments: "id, saleId, method",
      cashSessions: "id, number, status, openedAt",
      cashMovements: "id, cashSessionId, type, createdAt",
      purchaseOrders: "id, number, supplierId, status, createdAt",
      purchaseOrderItems: "id, orderId, productId",
      receipts: "id, number, orderId, supplierId, createdAt, invoiceNumber",
      receiptItems: "id, receiptId, orderItemId, productId, kind",
      supplierInvoices: "id, supplierId, orderId, receiptId, status, invoiceDate, dueDate, number",
      attachments: "id, createdAt, uploaded",
      outbox: "id, status, createdAt, nextAttemptAt, table, rowId",
      auditLogs: "id, createdAt, action, entity, entityId",
    });

    // WhatsApp integration is additive to the business schema. These tables
    // are device-local and are not part of the business outbox.
    this.version(2).stores({
      contacts: "id, phoneE164, type, [phoneE164+type]",
      whatsappQueue: "id, status, kind, createdAt, nextAttemptAt",
      whatsappLogs: "id, jobId, status, recipientPhone, createdAt, userId",
    });

    // Meta Cloud API adds the provider/purpose/template metadata. Existing
    // Baileys rows are explicitly marked so UI filters and audits stay clear.
    this.version(3)
      .stores({
        whatsappQueue: "id, status, kind, purpose, createdAt, nextAttemptAt",
        whatsappLogs:
          "id, jobId, status, provider, purpose, recipientPhone, createdAt, userId",
      })
      .upgrade(async (tx) => {
        await tx
          .table("whatsappQueue")
          .toCollection()
          .modify((job: Partial<WhatsAppQueueItem>) => {
            if (!job.purpose) job.purpose = "otro";
          });
        await tx
          .table("whatsappLogs")
          .toCollection()
          .modify((log: Partial<WhatsAppLog>) => {
            if (!log.provider) log.provider = "baileys";
            if (!log.purpose) log.purpose = "otro";
            if (!log.deliveryStatus) log.deliveryStatus = "unknown";
          });
      });
  }
}

export const db = new AppDatabase();

export const TABLE_NAMES = [
  "meta",
  "categories",
  "suppliers",
  "products",
  "presentations",
  "sackLots",
  "kardexMovements",
  "sales",
  "saleItems",
  "salePayments",
  "cashSessions",
  "cashMovements",
  "purchaseOrders",
  "purchaseOrderItems",
  "receipts",
  "receiptItems",
  "supplierInvoices",
  "attachments",
  "outbox",
  "auditLogs",
] as const;

/** Tables involved in a write transaction. Meta and files are included for atomicity. */
export const WRITE_TABLES = [...TABLE_NAMES];
