import { db, WRITE_TABLES } from "@/lib/db/db";
import { DomainError } from "./errors";
import { documentNumber, newId, toIso } from "./ids";
import { nextCounter } from "./meta";
import { audit, enqueueRow } from "./outbox";
import { assertPermission } from "./permissions";
import type { Actor, CashMovement, CashSession } from "./types";

export interface OpenCashSessionInput {
  openingFloatCents: number;
  notes?: string | null;
}

export async function getActiveCashSession(): Promise<CashSession | null> {
  const sessions = await db.cashSessions.where("status").equals("OPEN").sortBy("openedAt");
  return sessions[0] ?? null;
}

export async function openCashSession(input: OpenCashSessionInput, actor: Actor, at?: string): Promise<CashSession> {
  assertPermission(actor, "cash.manage");
  if (!Number.isInteger(input.openingFloatCents) || input.openingFloatCents < 0) {
    throw new DomainError("INVALID_AMOUNT", "El base de caja debe ser un valor entero no negativo.");
  }
  const openedAt = toIso(at);
  return db.transaction("rw", WRITE_TABLES, async () => {
    const open = await db.cashSessions.where("status").equals("OPEN").first();
    if (open) throw new DomainError("CASH_SESSION_OPEN", `La caja ${open.number} ya está abierta.`);
    const sequence = await nextCounter("cashSession");
    const session: CashSession = {
      id: newId(),
      number: documentNumber("CAJA", sequence),
      status: "OPEN",
      openedAt,
      openedBy: actor.id,
      openedByName: actor.name,
      openingFloatCents: input.openingFloatCents,
      notes: input.notes?.trim() || null,
      closedAt: null,
      closedBy: null,
      closedByName: null,
      expectedCashCents: null,
      countedCashCents: null,
      differenceCents: null,
      closeNotes: null,
    };
    await db.cashSessions.add(session);
    await enqueueRow("cashSessions", session.id, session as unknown as object, actor, openedAt);
    await audit(
      actor,
      "CASH_SESSION_OPENED",
      "cashSession",
      session.id,
      `${session.number} · base ${input.openingFloatCents} centavos`,
      openedAt,
    );
    return session;
  });
}

export async function addCashMovement(
  input: {
    sessionId: string;
    type: "CASH_IN" | "CASH_OUT";
    amountCents: number;
    reason: string;
  },
  actor: Actor,
  at?: string,
): Promise<CashMovement> {
  assertPermission(actor, "cash.manage");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new DomainError("INVALID_AMOUNT", "El valor del movimiento debe ser mayor que cero.");
  }
  const reason = input.reason.trim();
  if (!reason) throw new DomainError("INVALID_REASON", "Escribe el motivo del movimiento de caja.");
  const createdAt = toIso(at);

  return db.transaction("rw", WRITE_TABLES, async () => {
    const session = await db.cashSessions.get(input.sessionId);
    if (!session) throw new DomainError("CASH_SESSION_NOT_FOUND", "La sesión de caja no existe.");
    if (session.status !== "OPEN") throw new DomainError("CASH_SESSION_CLOSED", "La caja ya está cerrada.");
    const movement: CashMovement = {
      id: newId(),
      cashSessionId: session.id,
      type: input.type,
      amountCents: input.type === "CASH_IN" ? input.amountCents : -input.amountCents,
      reason,
      referenceId: null,
      createdAt,
      createdBy: actor.id,
      createdByName: actor.name,
    };
    await db.cashMovements.add(movement);
    await enqueueRow("cashMovements", movement.id, movement as unknown as object, actor, createdAt);
    await audit(
      actor,
      "CASH_MOVEMENT",
      "cashSession",
      session.id,
      `${input.type} · ${input.amountCents} centavos · ${reason}`,
      createdAt,
    );
    return movement;
  });
}

export async function getExpectedCash(sessionId: string): Promise<number> {
  const session = await db.cashSessions.get(sessionId);
  if (!session) throw new DomainError("CASH_SESSION_NOT_FOUND", "La sesión de caja no existe.");
  const movements = await db.cashMovements.where("cashSessionId").equals(sessionId).toArray();
  return session.openingFloatCents + movements.reduce((sum, movement) => sum + movement.amountCents, 0);
}

export async function closeCashSession(
  input: { sessionId: string; countedCashCents: number; notes?: string | null },
  actor: Actor,
  at?: string,
): Promise<CashSession> {
  assertPermission(actor, "cash.manage");
  if (!Number.isInteger(input.countedCashCents) || input.countedCashCents < 0) {
    throw new DomainError("INVALID_AMOUNT", "El efectivo contado debe ser un valor entero no negativo.");
  }
  const closedAt = toIso(at);

  return db.transaction("rw", WRITE_TABLES, async () => {
    const session = await db.cashSessions.get(input.sessionId);
    if (!session) throw new DomainError("CASH_SESSION_NOT_FOUND", "La sesión de caja no existe.");
    if (session.status !== "OPEN") throw new DomainError("CASH_SESSION_CLOSED", "La caja ya está cerrada.");

    const movements = await db.cashMovements.where("cashSessionId").equals(session.id).toArray();
    const expectedCashCents =
      session.openingFloatCents + movements.reduce((sum, movement) => sum + movement.amountCents, 0);
    const differenceCents = input.countedCashCents - expectedCashCents;

    const closed: CashSession = {
      ...session,
      status: "CLOSED",
      closedAt,
      closedBy: actor.id,
      closedByName: actor.name,
      expectedCashCents,
      countedCashCents: input.countedCashCents,
      differenceCents,
      closeNotes: input.notes?.trim() || null,
    };
    await db.cashSessions.put(closed);
    await enqueueRow("cashSessions", closed.id, closed as unknown as object, actor, closedAt);
    await audit(
      actor,
      "CASH_SESSION_CLOSED",
      "cashSession",
      closed.id,
      `${closed.number} · esperado ${expectedCashCents} · contado ${input.countedCashCents} · diferencia ${differenceCents}`,
      closedAt,
    );
    return closed;
  });
}
