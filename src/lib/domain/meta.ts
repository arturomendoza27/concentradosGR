import { db } from "@/lib/db/db";
import { DomainError } from "./errors";
import { newId } from "./ids";
import { assertPermission } from "./permissions";
import type { Actor, BusinessSettings, MetaRow } from "./types";

export const DEFAULT_BUSINESS: BusinessSettings = {
  name: "ConcentradosGR",
  slogan: "Concentrados, insumos y aves",
  taxId: "NIT 901.234.567-8",
  address: "Carrera 12 # 8-45, Local 3",
  city: "Villavicencio, Meta",
  phone: "+57 300 123 4567",
  whatsapp: "+57 300 123 4567",
  email: "ventas@concentradosgr.com",
  currency: "COP",
  locale: "es-CO",
  logoDataUrl: null,
  ticketFooter: "¡Gracias por su compra! Lo esperamos pronto.",
};

export async function getMetaValue<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMetaValue<T>(key: string, value: T): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getBusinessSettings(): Promise<BusinessSettings> {
  const stored = await getMetaValue<Partial<BusinessSettings>>("business", {});
  return { ...DEFAULT_BUSINESS, ...stored };
}

export async function saveBusinessSettings(settings: BusinessSettings, actor: Actor): Promise<void> {
  assertPermission(actor, "settings.manage");
  await db.transaction("rw", db.meta, db.auditLogs, db.outbox, async () => {
    await db.meta.put({ key: "business", value: settings });
    await db.meta.put({ key: "business.updatedAt", value: new Date().toISOString() });
    await db.auditLogs.add({
      id: newId(),
      action: "BUSINESS_SETTINGS_UPDATED",
      entity: "meta",
      entityId: "business",
      actorId: actor.id,
      actorName: actor.name,
      role: actor.role,
      details: "Datos del negocio actualizados",
      createdAt: new Date().toISOString(),
      deviceId: actor.deviceId,
    });
  });
}

export async function getDeviceId(): Promise<string> {
  const existing = await db.meta.get("deviceId");
  if (existing && typeof existing.value === "string") return existing.value;
  const id = newId();
  await db.meta.put({ key: "deviceId", value: id });
  return id;
}

export async function getCounterValue(prefix: string): Promise<number> {
  const row = await db.meta.get(`counter.${prefix}`);
  return row && typeof row.value === "number" ? row.value : 0;
}

/** Must be called inside a read/write transaction. Returns a monotonically increasing sequence. */
export async function nextCounter(prefix: string): Promise<number> {
  const key = `counter.${prefix}`;
  const row = await db.meta.get(key);
  const next = (row && typeof row.value === "number" ? row.value : 0) + 1;
  const entry: MetaRow = { key, value: next };
  await db.meta.put(entry);
  return next;
}

export async function ensureCategories(categories: Array<{ name: string; color: string }>): Promise<void> {
  const count = await db.categories.count();
  if (count > 0) return;
  const now = new Date().toISOString();
  await db.categories.bulkAdd(
    categories.map((category) => ({
      id: newId(),
      name: category.name,
      color: category.color,
      createdAt: now,
    })),
  );
}

export async function createSupplier(
  input: { name: string; contactName?: string; phone?: string; email?: string; address?: string; notes?: string },
  actor: Actor,
): Promise<{ id: string; name: string }> {
  assertPermission(actor, "suppliers.manage");
  const name = input.name.trim();
  if (!name) throw new DomainError("INVALID_SUPPLIER", "El nombre del proveedor es obligatorio.");
  const duplicate = await db.suppliers.where("name").equalsIgnoreCase(name).first();
  if (duplicate) return { id: duplicate.id, name: duplicate.name };
  const now = new Date().toISOString();
  const supplier = {
    id: newId(),
    name,
    contactName: input.contactName?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    notes: input.notes?.trim() || null,
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction("rw", db.suppliers, db.outbox, db.auditLogs, async () => {
    await db.suppliers.add(supplier);
    await db.outbox.add({
      id: newId(),
      table: "suppliers",
      rowId: supplier.id,
      operation: "upsert",
      payload: supplier as unknown as Record<string, unknown>,
      createdAt: now,
      attempts: 0,
      nextAttemptAt: now,
      status: "PENDING",
      deviceId: actor.deviceId,
    });
  });
  return { id: supplier.id, name: supplier.name };
}
