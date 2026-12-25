import { DomainError } from "./errors";
import type { Actor, Role } from "./types";

export type Permission =
  | "pos.sell"
  | "inventory.adjust"
  | "inventory.edit"
  | "pricing.bulk"
  | "orders.manage"
  | "receipts.manage"
  | "payments.manage"
  | "cash.manage"
  | "reports.view"
  | "reports.profit"
  | "reports.finance"
  | "settings.manage"
  | "suppliers.manage";

const MATRIX: Record<Role, Permission[]> = {
  ADMIN: [
    "pos.sell",
    "inventory.adjust",
    "inventory.edit",
    "pricing.bulk",
    "orders.manage",
    "receipts.manage",
    "payments.manage",
    "cash.manage",
    "reports.view",
    "reports.profit",
    "reports.finance",
    "settings.manage",
    "suppliers.manage",
  ],
  CASHIER: ["pos.sell", "cash.manage", "reports.view"],
  WAREHOUSE: [
    "inventory.adjust",
    "inventory.edit",
    "orders.manage",
    "receipts.manage",
    "reports.view",
    "suppliers.manage",
  ],
};

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export function assertPermission(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) {
    throw new DomainError("FORBIDDEN", "Tu rol no tiene permiso para esta acción.");
  }
}
