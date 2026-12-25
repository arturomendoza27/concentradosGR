import type {
  BaseUnit,
  CashMovementType,
  MovementType,
  OrderStatus,
  PaymentMethod,
  PresentationKind,
  Role,
  SupplierInvoiceStatus,
} from "./types";

/** Human label for the product's inventory unit ("unit" -> "unidad"). */
export function baseUnitLabel(unit: BaseUnit | string): string {
  if (unit === "unit") return "unidad";
  return unit || "unidad";
}

/**
 * Label for the unit in which a presentation is sold.
 * Bulk presentations can be kg, lb or unit, so the name is the best signal we store.
 */
export function presentationUnitLabel(kind: PresentationKind, name: string, baseUnit: BaseUnit | string): string {
  if (kind === "SACK") return "bulto";
  const normalized = name.toLowerCase();
  if (normalized.includes("libra") || /\blb\b/.test(normalized)) return "libra";
  if (normalized.includes("kg") || normalized.includes("kilo")) return "kg";
  if (normalized.includes("unidad")) return "unidad";
  return baseUnitLabel(baseUnit);
}

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  RECEPCION: "Recepción",
  VENTA_BULTO: "Venta bulto",
  VENTA_GRANEL: "Venta granel",
  APERTURA_BULTO: "Apertura de bulto",
  AJUSTE_POSITIVO: "Ajuste positivo",
  AJUSTE_NEGATIVO: "Ajuste negativo",
  MERMA_GRANEL: "Merma de granel",
  DEVOLUCION: "Devolución",
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT: "Borrador",
  SENT: "Enviado",
  PARTIALLY_RECEIVED: "Parcial",
  RECEIVED: "Recibido",
  CLOSED: "Cerrado",
  CANCELLED: "Cancelado",
};

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: "Efectivo",
  TRANSFER: "Transferencia",
  CREDIT: "Crédito",
};

export const CASH_MOVEMENT_LABELS: Record<CashMovementType, string> = {
  SALE: "Venta",
  CASH_IN: "Ingreso",
  CASH_OUT: "Egreso",
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Dueño / Administrador",
  CASHIER: "Cajero",
  WAREHOUSE: "Bodega",
};

export const PRESENTATION_KIND_LABELS: Record<PresentationKind, string> = {
  SACK: "Bulto",
  BULK: "Granel / suelto",
};

export const INVOICE_STATUS_LABELS: Record<SupplierInvoiceStatus, string> = {
  PENDING: "Pendiente",
  PARTIAL: "Abonada",
  PAID: "Pagada",
};

export const ORDER_STATUS_FLOW: OrderStatus[] = [
  "DRAFT",
  "SENT",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CLOSED",
];
