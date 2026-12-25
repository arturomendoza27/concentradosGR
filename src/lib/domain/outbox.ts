import { db } from "@/lib/db/db";
import { newId } from "./ids";
import type { Actor, AuditLog, OutboxEntry, SyncTable } from "./types";

/** Add one idempotent row operation to the outbox. Must run inside a write transaction. */
export async function enqueueRow(
  table: SyncTable,
  rowId: string,
  payload: object,
  actor: Actor,
  createdAt: string,
): Promise<OutboxEntry> {
  const entry: OutboxEntry = {
    id: newId(),
    table,
    rowId,
    operation: "upsert",
    payload: payload as Record<string, unknown>,
    createdAt,
    attempts: 0,
    nextAttemptAt: createdAt,
    status: "PENDING",
    deviceId: actor.deviceId,
  };
  await db.outbox.add(entry);
  return entry;
}

/** Persist a critical-action audit row. Must run inside a write transaction. */
export async function audit(
  actor: Actor,
  action: string,
  entity: string,
  entityId: string,
  details: string,
  createdAt: string,
): Promise<AuditLog> {
  const entry: AuditLog = {
    id: newId(),
    action,
    entity,
    entityId,
    actorId: actor.id,
    actorName: actor.name,
    role: actor.role,
    details,
    createdAt,
    deviceId: actor.deviceId,
  };
  await db.auditLogs.add(entry);
  return entry;
}
