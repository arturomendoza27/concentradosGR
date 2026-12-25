"use client";

import type { Table } from "dexie";
import { db } from "@/lib/db/db";
import type { OutboxEntry, SyncTable } from "@/lib/domain/types";
import { getMetaValue, setMetaValue } from "@/lib/domain/meta";
import { uploadAttachmentToSupabase } from "@/lib/files";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";

interface SyncTableConfig {
  local: SyncTable;
  remote: string;
  /** Fields that are server-derived and must never be overwritten from a client. */
  omitOnPush?: string[];
  /** Immutable ledger/document rows: retries use ON CONFLICT DO NOTHING. */
  appendOnly?: boolean;
}

/**
 * Parent tables first. Products are pushed before movements, and every movement is
 * idempotent by its client-generated UUID.
 */
const TABLES: SyncTableConfig[] = [
  { local: "categories", remote: "categories" },
  { local: "suppliers", remote: "suppliers" },
  {
    local: "products",
    remote: "products",
    omitOnPush: ["stockSacksClosed", "stockClosedBase", "stockBulkBase", "avgCostBaseCents"],
  },
  { local: "presentations", remote: "presentations" },
  { local: "purchaseOrders", remote: "purchase_orders" },
  { local: "purchaseOrderItems", remote: "purchase_order_items" },
  { local: "cashSessions", remote: "cash_sessions" },
  { local: "receipts", remote: "receipts", appendOnly: true },
  { local: "receiptItems", remote: "receipt_items", appendOnly: true },
  { local: "supplierInvoices", remote: "supplier_invoices" },
  { local: "sales", remote: "sales", appendOnly: true },
  { local: "saleItems", remote: "sale_items", appendOnly: true },
  { local: "salePayments", remote: "sale_payments", appendOnly: true },
  { local: "sackLots", remote: "sack_lots" },
  { local: "kardexMovements", remote: "kardex_movements", appendOnly: true },
  { local: "cashMovements", remote: "cash_movements", appendOnly: true },
  { local: "auditLogs", remote: "audit_logs", appendOnly: true },
];

const TABLE_ORDER = new Map(TABLES.map((table, index) => [table.local, index]));
const PAGE_SIZE = 1_000;
const PUSH_CHUNK = 400;

export interface SyncResult {
  ok: boolean;
  configured: boolean;
  pushed: number;
  pulled: number;
  pending: number;
  error?: string;
}

function toSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function toCamelKey(key: string): string {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function mapKeysDeep(value: unknown, mapper: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => mapKeysDeep(item, mapper));
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const result: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      result[mapper(key)] = mapKeysDeep(inner, mapper);
    }
    return result;
  }
  return value;
}

function remoteRow(entry: OutboxEntry, config: SyncTableConfig): Record<string, unknown> {
  let payload: Record<string, unknown> = { ...entry.payload };
  for (const field of config.omitOnPush ?? []) delete payload[field];
  payload = mapKeysDeep(payload, toSnakeKey) as Record<string, unknown>;
  return payload;
}

function localRow(row: Record<string, unknown>): Record<string, unknown> {
  return mapKeysDeep(row, toCamelKey) as Record<string, unknown>;
}

export async function getPendingOutboxCount(): Promise<number> {
  return db.outbox.where("status").notEqual("SYNCED").count();
}

async function markEntries(entries: OutboxEntry[], patch: Partial<OutboxEntry>): Promise<void> {
  await db.outbox.bulkPut(entries.map((entry) => ({ ...entry, ...patch, attempts: entry.attempts + 1 })));
}

function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

async function pushOutbox(force: boolean): Promise<{ pushed: number; error?: string }> {
  const client = getSupabaseBrowserClient();
  const session = await client.auth.getSession();
  if (!session.data.session) {
    return { pushed: 0, error: "Inicia sesión con Supabase para sincronizar." };
  }

  let pushed = 0;
  let error: string | undefined;

  const now = new Date().toISOString();
  const pending = (await db.outbox.where("status").notEqual("SYNCED").toArray())
    .filter((entry) => force || entry.nextAttemptAt <= now)
    .sort((a, b) => {
      const orderA = TABLE_ORDER.get(a.table) ?? 999;
      const orderB = TABLE_ORDER.get(b.table) ?? 999;
      return orderA - orderB || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    });

  for (const config of TABLES) {
    const entries = pending.filter((entry) => entry.table === config.local);
    for (let index = 0; index < entries.length; index += PUSH_CHUNK) {
      const chunk = entries.slice(index, index + PUSH_CHUNK);
      const rows = chunk.map((entry) => remoteRow(entry, config));
      const { error: pushError } = await client
        .from(config.remote)
        .upsert(rows, { onConflict: "id", ignoreDuplicates: Boolean(config.appendOnly) });
      if (pushError) {
        error = `${config.remote}: ${errorText(pushError)}`;
        const now = Date.now();
        await db.outbox.bulkPut(
          chunk.map((entry) => {
            const attempts = entry.attempts + 1;
            const delayMinutes = Math.min(60, 2 ** Math.min(attempts, 6));
            return {
              ...entry,
              attempts,
              status: "ERROR" as const,
              lastError: pushError.message,
              nextAttemptAt: new Date(now + delayMinutes * 60_000).toISOString(),
            };
          }),
        );
        return { pushed, error };
      }
      await markEntries(chunk, { status: "SYNCED", lastError: null });
      pushed += chunk.length;
    }
  }
  return { pushed, error };
}

/**
 * Invoice photos/PDFs live as blobs in IndexedDB. When Supabase is available we
 * upload them to Storage and upsert their metadata so accounting keeps originals.
 * A failure here must never block sales, kardex or cash synchronization.
 */
async function flushAttachments(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const pending = await db.attachments.filter((attachment) => !attachment.uploaded).toArray();
  for (const attachment of pending) {
    try {
      await uploadAttachmentToSupabase(attachment);
    } catch {
      // Retried on the next sync; the local copy remains available offline.
    }
  }
}

async function pullSnapshot(): Promise<{ pulled: number; error?: string }> {
  const client = getSupabaseBrowserClient();
  const session = await client.auth.getSession();
  if (!session.data.session) return { pulled: 0, error: "Sesión de Supabase no disponible." };

  let pulled = 0;
  for (const config of TABLES) {
    // Never overwrite a local change that has not been accepted by the server yet.
    const stillPending = await db.outbox.where("status").notEqual("SYNCED").count();
    if (stillPending > 0) {
      return { pulled, error: "Hay cambios locales pendientes; se reintentará la sincronización." };
    }

    const table = db.table(config.local) as Table<Record<string, unknown>, string>;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await client
        .from(config.remote)
        .select("*")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) return { pulled, error: `${config.remote}: ${errorText(error)}` };
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      if (rows.length > 0) {
        await table.bulkPut(rows.map(localRow));
        pulled += rows.length;
      }
      if (rows.length < PAGE_SIZE) break;
    }
  }
  return { pulled };
}

async function runSync(force: boolean): Promise<SyncResult> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      configured: false,
      pushed: 0,
      pulled: 0,
      pending: await getPendingOutboxCount(),
      error: "Sincronización no configurada. La app sigue funcionando en modo local.",
    };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      ok: false,
      configured: true,
      pushed: 0,
      pulled: 0,
      pending: await getPendingOutboxCount(),
      error: "Sin conexión. Los cambios quedan en la cola local.",
    };
  }

  await flushAttachments();
  const push = await pushOutbox(force);
  let pulled = 0;
  let error = push.error;

  if (!error) {
    const pending = await getPendingOutboxCount();
    if (pending === 0) {
      const pull = await pullSnapshot();
      pulled = pull.pulled;
      error = pull.error;
    } else {
      error = force
        ? "Quedan cambios pendientes por enviar."
        : "Hay cambios en espera de reintento. Pulsa sincronizar para forzar el envío.";
    }
  }

  const pending = await getPendingOutboxCount();
  if (!error) await setMetaValue("lastSyncAt", new Date().toISOString());
  return {
    ok: !error,
    configured: true,
    pushed: push.pushed,
    pulled,
    pending,
    error,
  };
}

let inFlight: Promise<SyncResult> | null = null;

/**
 * Manual or automatic two-way sync. Never runs two sync cycles at the same time.
 * `force` ignores the exponential backoff window (used by the explicit sync button).
 */
export function syncNow(force = false): Promise<SyncResult> {
  if (inFlight) return inFlight;
  inFlight = runSync(force).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export async function getLastSyncAt(): Promise<string | null> {
  return getMetaValue<string | null>("lastSyncAt", null);
}
