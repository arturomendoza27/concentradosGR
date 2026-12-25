"use client";

import { db } from "@/lib/db/db";
import { useAuthStore } from "@/lib/auth/auth-store";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { newId } from "@/lib/domain/ids";
import {
  getSessionStatus,
  getWhatsAppMessageStatus,
  isWhatsAppEnabled,
  sendWhatsAppDocument,
  sendWhatsAppImage,
  sendWhatsAppText,
  WhatsAppApiError,
} from "./api";
import { contactIdFor, normalizePhoneE164 } from "./phone";
import type {
  Contact,
  WhatsAppLog,
  WhatsAppLogStatus,
  WhatsAppMessageKind,
  WhatsAppQueueItem,
  WhatsAppQueuePayload,
  WhatsAppRecipientType,
} from "./types";

const MAX_ATTEMPTS = 5;
const MAX_OFFLINE_MEDIA_BYTES = 2.5 * 1024 * 1024;
const DRAIN_BATCH_SIZE = 25;
const STALE_SENDING_MS = 2 * 60 * 1000;

export interface WhatsAppRecipientInput {
  to: string;
  recipientType: WhatsAppRecipientType;
  recipientName?: string | null;
  /** Required for customers; suppliers are considered registered contacts. */
  optIn?: boolean;
  relatedEntity?: { type: string; id: string } | null;
}

export interface WhatsAppTextInput extends WhatsAppRecipientInput {
  text: string;
}

export interface WhatsAppImageInput extends WhatsAppRecipientInput {
  imageDataUrl: string;
  caption?: string;
}

export interface WhatsAppDocumentInput extends WhatsAppRecipientInput {
  documentBase64: string;
  fileName: string;
  caption?: string;
}

export interface WhatsAppDrainResult {
  processed: number;
  sent: number;
  failed: number;
  queued: number;
  skipped?: string;
  error?: string;
}

interface EnqueueInternal {
  kind: WhatsAppMessageKind;
  to: string;
  recipientType: WhatsAppRecipientType;
  recipientName?: string | null;
  optIn: boolean;
  payload: WhatsAppQueuePayload;
  relatedEntity?: { type: string; id: string } | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function currentActor(): { id: string; name: string } {
  const user = useAuthStore.getState().user;
  if (!user) throw new Error("Inicia sesión para usar WhatsApp.");
  return { id: user.id, name: user.name };
}

function parseBase64Payload(
  input: string,
  defaultMimeType: string,
  label: string,
): { base64: string; mimeType: string } {
  const raw = input.trim();
  const dataUrl = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/is.exec(raw);
  const base64 = (dataUrl?.[2] ?? raw).replace(/\s+/g, "");
  if (!base64) throw new Error(`El archivo de ${label} está vacío.`);
  if (!/^[A-Za-z0-9+/=]+$/.test(base64)) {
    throw new Error(`El archivo de ${label} no es un base64 válido.`);
  }
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes > MAX_OFFLINE_MEDIA_BYTES) {
    throw new Error(
      `El archivo de ${label} supera ${Math.round(MAX_OFFLINE_MEDIA_BYTES / 1024 / 1024)} MB, el máximo para la cola offline.`,
    );
  }
  return {
    base64,
    mimeType: dataUrl?.[1]?.toLowerCase() ?? defaultMimeType,
  };
}

function logStatusForQueue(status: WhatsAppQueueItem["status"]): WhatsAppLogStatus {
  if (status === "sent") return "sent";
  if (status === "failed") return "failed";
  return "queued";
}

function retryDelayMs(attempts: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.min(attempts, 5));
}

function asErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Error desconocido al enviar WhatsApp.";
}

async function syncContactToSupabase(contact: Contact): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  try {
    const client = getSupabaseBrowserClient();
    const { data } = await client.auth.getSession();
    if (!data.session) return;
    const { error } = await client.from("contacts").upsert(
      {
        id: contact.id,
        phone_e164: contact.phoneE164,
        name: contact.name ?? null,
        type: contact.type,
        whatsapp_opt_in: contact.whatsappOptIn,
        created_at: contact.createdAt,
        updated_at: contact.updatedAt,
      },
      { onConflict: "id" },
    );
    if (error) console.warn("[whatsapp] No se pudo sincronizar el contacto:", error.message);
  } catch {
    // Contact sync is best-effort and never blocks the local queue.
  }
}

async function syncLogToSupabase(log: WhatsAppLog): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  try {
    const client = getSupabaseBrowserClient();
    const { data } = await client.auth.getSession();
    if (!data.session) return;
    const { error } = await client.from("whatsapp_logs").upsert(
      {
        id: log.id,
        job_id: log.jobId,
        user_id: data.session.user.id,
        user_name: log.userName,
        recipient_type: log.recipientType,
        recipient_phone: log.recipientPhone,
        recipient_name: log.recipientName ?? null,
        message_kind: log.messageKind,
        related_entity_type: log.relatedEntityType ?? null,
        related_entity_id: log.relatedEntityId ?? null,
        status: log.status,
        attempts: log.attempts,
        wa_message_id: log.waMessageId ?? null,
        error_message: log.errorMessage ?? null,
        created_at: log.createdAt,
        updated_at: log.updatedAt,
        sent_at: log.sentAt ?? null,
      },
      { onConflict: "id" },
    );
    if (error) console.warn("[whatsapp] No se pudo sincronizar el registro:", error.message);
  } catch {
    // Logs remain local; the next attempt will update them when online.
  }
}

async function enqueueMessage(input: EnqueueInternal): Promise<WhatsAppQueueItem> {
  const actor = currentActor();
  let to: string;
  try {
    to = normalizePhoneE164(input.to);
  } catch (error) {
    throw new Error(asErrorMessage(error));
  }

  if (input.recipientType === "customer" && input.optIn !== true) {
    throw new Error("El cliente debe autorizar (opt-in) recepción de mensajes por WhatsApp.");
  }

  const recipientName = input.recipientName?.trim() || null;
  const contactId = contactIdFor(to, input.recipientType);
  const timestamp = nowIso();
  const jobId = newId();
  const logId = newId();

  let job!: WhatsAppQueueItem;
  let contact!: Contact;
  let log!: WhatsAppLog;

  await db.transaction("rw", [db.contacts, db.whatsappQueue, db.whatsappLogs], async () => {
    const existingContact = await db.contacts.get(contactId);
    contact = {
      id: contactId,
      phoneE164: to,
      name: recipientName ?? existingContact?.name ?? null,
      type: input.recipientType,
      whatsappOptIn: input.recipientType === "supplier" ? true : input.optIn === true,
      createdAt: existingContact?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };
    await db.contacts.put(contact);

    job = {
      id: jobId,
      kind: input.kind,
      to,
      recipientType: input.recipientType,
      recipientName: contact.name,
      contactId,
      payload: input.payload,
      relatedEntityType: input.relatedEntity?.type ?? null,
      relatedEntityId: input.relatedEntity?.id ?? null,
      status: "queued",
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      nextAttemptAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
      userId: actor.id,
      userName: actor.name,
    };
    await db.whatsappQueue.put(job);

    log = {
      id: logId,
      jobId,
      userId: actor.id,
      userName: actor.name,
      recipientType: input.recipientType,
      recipientPhone: to,
      recipientName: contact.name,
      messageKind: input.kind,
      relatedEntityType: input.relatedEntity?.type ?? null,
      relatedEntityId: input.relatedEntity?.id ?? null,
      status: "queued",
      attempts: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await db.whatsappLogs.put(log);
  });

  void syncContactToSupabase(contact);
  void syncLogToSupabase(log);
  void drainWhatsAppQueue();
  return job;
}

export function enqueueTextMessage(input: WhatsAppTextInput): Promise<WhatsAppQueueItem> {
  const text = input.text.trim();
  if (!text) throw new Error("El mensaje de WhatsApp está vacío.");
  if (text.length > 4_096) throw new Error("El mensaje supera el máximo de 4096 caracteres.");
  return enqueueMessage({
    kind: "text",
    to: input.to,
    recipientType: input.recipientType,
    recipientName: input.recipientName,
    optIn: input.optIn === true,
    payload: { text },
    relatedEntity: input.relatedEntity,
  });
}

export function enqueueImageMessage(input: WhatsAppImageInput): Promise<WhatsAppQueueItem> {
  const image = parseBase64Payload(input.imageDataUrl, "image/jpeg", "imagen");
  if (!image.mimeType.startsWith("image/")) {
    throw new Error("El ticket o pedido no se generó como una imagen válida.");
  }
  return enqueueMessage({
    kind: "image",
    to: input.to,
    recipientType: input.recipientType,
    recipientName: input.recipientName,
    optIn: input.optIn === true,
    payload: {
      imageBase64: image.base64,
      imageMimeType: image.mimeType,
      caption: (input.caption ?? "").trim().slice(0, 1_024),
    },
    relatedEntity: input.relatedEntity,
  });
}

export function enqueueDocumentMessage(input: WhatsAppDocumentInput): Promise<WhatsAppQueueItem> {
  const document = parseBase64Payload(input.documentBase64, "application/pdf", "documento");
  return enqueueMessage({
    kind: "document",
    to: input.to,
    recipientType: input.recipientType,
    recipientName: input.recipientName,
    optIn: input.optIn === true,
    payload: {
      documentBase64: document.base64,
      documentMimeType: "application/pdf",
      fileName: input.fileName.trim() || "documento.pdf",
      caption: (input.caption ?? "").trim().slice(0, 1_024),
    },
    relatedEntity: input.relatedEntity,
  });
}

export function drainWhatsAppQueue(force = false): Promise<WhatsAppDrainResult> {
  if (drainInFlight) return drainInFlight;
  drainInFlight = runWhatsAppDrain(force).finally(() => {
    drainInFlight = null;
  });
  return drainInFlight;
}

let drainInFlight: Promise<WhatsAppDrainResult> | null = null;

async function countQueued(): Promise<number> {
  return db.whatsappQueue.where("status").equals("queued").count();
}

async function updateJobAndLog(
  job: WhatsAppQueueItem,
  patch: Partial<WhatsAppQueueItem>,
  logPatch: Partial<WhatsAppLog>,
): Promise<WhatsAppLog | null> {
  let updatedLog: WhatsAppLog | null = null;
  await db.transaction("rw", [db.whatsappQueue, db.whatsappLogs], async () => {
    await db.whatsappQueue.update(job.id, patch);
    const log = await db.whatsappLogs.where("jobId").equals(job.id).first();
    if (log) {
      await db.whatsappLogs.update(log.id, logPatch);
      updatedLog = { ...log, ...logPatch };
    }
  });
  if (updatedLog) void syncLogToSupabase(updatedLog);
  return updatedLog;
}

async function sendQueuedJob(job: WhatsAppQueueItem): Promise<string> {
  if (job.kind === "text") {
    if (!job.payload.text) throw new WhatsAppApiError(400, "INVALID_BODY", "El mensaje está vacío.");
    const result = await sendWhatsAppText({
      to: job.to,
      text: job.payload.text,
      messageId: job.id,
    });
    return result.messageId;
  }
  if (job.kind === "image") {
    if (!job.payload.imageBase64) {
      throw new WhatsAppApiError(400, "INVALID_BODY", "La imagen del mensaje está vacía.");
    }
    const result = await sendWhatsAppImage({
      to: job.to,
      base64: job.payload.imageBase64,
      caption: job.payload.caption ?? "",
      mimetype: job.payload.imageMimeType ?? "image/jpeg",
      messageId: job.id,
    });
    return result.messageId;
  }
  if (!job.payload.documentBase64 || !job.payload.fileName) {
    throw new WhatsAppApiError(400, "INVALID_BODY", "El documento del mensaje está incompleto.");
  }
  const result = await sendWhatsAppDocument({
    to: job.to,
    base64: job.payload.documentBase64,
    filename: job.payload.fileName,
    caption: job.payload.caption ?? "",
    messageId: job.id,
  });
  return result.messageId;
}

async function runWhatsAppDrain(force: boolean): Promise<WhatsAppDrainResult> {
  if (!isWhatsAppEnabled()) {
    return { processed: 0, sent: 0, failed: 0, queued: await countQueued(), skipped: "disabled" };
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { processed: 0, sent: 0, failed: 0, queued: await countQueued(), skipped: "offline" };
  }

  // Recover jobs left in "sending" by a tab that was closed mid-flight.
  const staleBefore = new Date(Date.now() - STALE_SENDING_MS).toISOString();
  const stale = await db.whatsappQueue
    .where("status")
    .equals("sending")
    .filter((job) => job.updatedAt <= staleBefore)
    .toArray();
  if (stale.length > 0) {
    const timestamp = nowIso();
    await Promise.all(
      stale.map((job) =>
        db.whatsappQueue.update(job.id, { status: "queued", nextAttemptAt: timestamp, updatedAt: timestamp }),
      ),
    );
  }

  const dueTimestamp = nowIso();
  const due = (
    await db.whatsappQueue
      .where("status")
      .equals("queued")
      .filter((job) => force || job.nextAttemptAt <= dueTimestamp)
      .sortBy("createdAt")
  ).slice(0, DRAIN_BATCH_SIZE);

  if (due.length === 0) {
    return { processed: 0, sent: 0, failed: 0, queued: await countQueued() };
  }

  let session: Awaited<ReturnType<typeof getSessionStatus>>;
  try {
    session = await getSessionStatus();
  } catch (error) {
    return {
      processed: 0,
      sent: 0,
      failed: 0,
      queued: await countQueued(),
      error: asErrorMessage(error),
    };
  }
  if (session.status !== "connected") {
    return {
      processed: 0,
      sent: 0,
      failed: 0,
      queued: await countQueued(),
      skipped: session.status,
    };
  }

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const queued of due) {
    const job = await db.whatsappQueue.get(queued.id);
    if (!job || job.status !== "queued") continue;

    const sendingAt = nowIso();
    await db.whatsappQueue.update(job.id, { status: "sending", updatedAt: sendingAt });
    processed += 1;

    try {
      const messageId = await sendQueuedJob(job);
      const sentAt = nowIso();
      const log = await updateJobAndLog(
        job,
        {
          status: "sent",
          sentAt,
          updatedAt: sentAt,
          waMessageId: messageId,
          lastError: null,
        },
        {
          status: "sent",
          sentAt,
          updatedAt: sentAt,
          waMessageId: messageId,
          errorMessage: null,
        },
      );
      const contact = await db.contacts.get(job.contactId);
      if (contact) void syncContactToSupabase(contact);
      void log;
      sent += 1;
    } catch (error) {
      const apiError = error instanceof WhatsAppApiError ? error : null;
      const message = asErrorMessage(error);
      const updatedAt = nowIso();
      const attempts = job.attempts;

      if (apiError?.status === 429 || apiError?.code === "RATE_LIMITED") {
        await updateJobAndLog(
          job,
          {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + (apiError.retryAfterMs ?? 60_000)).toISOString(),
            updatedAt,
            lastError: message,
          },
          { status: "queued", updatedAt, errorMessage: message },
        );
        break;
      }
      if (apiError?.status === 409 || apiError?.code === "WA_NOT_CONNECTED") {
        await updateJobAndLog(
          job,
          {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + 30_000).toISOString(),
            updatedAt,
            lastError: message,
          },
          { status: "queued", updatedAt, errorMessage: message },
        );
        break;
      }
      if (apiError && [401, 403].includes(apiError.status)) {
        await updateJobAndLog(
          job,
          {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            updatedAt,
            lastError: message,
          },
          { status: "queued", updatedAt, errorMessage: message },
        );
        break;
      }
      if (apiError?.status === 503 || apiError?.status === 404) {
        await updateJobAndLog(
          job,
          {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + 2 * 60_000).toISOString(),
            updatedAt,
            lastError: message,
          },
          { status: "queued", updatedAt, errorMessage: message },
        );
        break;
      }

      const permanent =
        apiError !== null &&
        apiError.status >= 400 &&
        apiError.status < 500 &&
        ![408, 409, 425, 429].includes(apiError.status);

      if (permanent) {
        await updateJobAndLog(
          job,
          { status: "failed", updatedAt, lastError: message },
          { status: "failed", updatedAt, errorMessage: message },
        );
        failed += 1;
        continue;
      }

      const nextAttempts = attempts + 1;
      if (nextAttempts >= job.maxAttempts) {
        await updateJobAndLog(
          job,
          {
            status: "failed",
            attempts: nextAttempts,
            updatedAt,
            lastError: message,
          },
          { status: "failed", attempts: nextAttempts, updatedAt, errorMessage: message },
        );
        failed += 1;
        continue;
      }

      // Network errors, 5xx and bridge send failures are retried with backoff.
      await updateJobAndLog(
        job,
        {
          status: "queued",
          attempts: nextAttempts,
          nextAttemptAt: new Date(Date.now() + retryDelayMs(nextAttempts)).toISOString(),
          updatedAt,
          lastError: message,
        },
        { status: "queued", attempts: nextAttempts, updatedAt, errorMessage: message },
      );
      break;
    }
  }

  return { processed, sent, failed, queued: await countQueued() };
}

/** Poll the bridge for delivery receipts of recently sent messages. */
export async function refreshWhatsAppDeliveryStatuses(limit = 25): Promise<number> {
  if (!isWhatsAppEnabled()) return 0;
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;

  const sentLogs = await db.whatsappLogs.where("status").equals("sent").toArray();
  const candidates = sentLogs
    .filter((log) => Boolean(log.waMessageId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);

  let updated = 0;
  for (const log of candidates) {
    if (!log.waMessageId) continue;
    try {
      const delivery = await getWhatsAppMessageStatus(log.waMessageId);
      let nextStatus: WhatsAppLogStatus | null = null;
      if (["delivered", "read", "played"].includes(delivery.status)) nextStatus = "delivered";
      else if (delivery.status === "failed") nextStatus = "failed";
      if (!nextStatus || nextStatus === log.status) continue;
      const timestamp = nowIso();
      await db.whatsappLogs.update(log.id, {
        status: nextStatus,
        updatedAt: timestamp,
        errorMessage: nextStatus === "failed" ? "WhatsApp reportó un error de entrega." : null,
      });
      void syncLogToSupabase({
        ...log,
        status: nextStatus,
        updatedAt: timestamp,
        errorMessage: nextStatus === "failed" ? "WhatsApp reportó un error de entrega." : null,
      });
      updated += 1;
    } catch {
      // The UI will retry on the next tick; the local queue is unaffected.
      break;
    }
  }
  return updated;
}

export async function retryWhatsAppQueueItem(id: string): Promise<void> {
  const job = await db.whatsappQueue.get(id);
  if (!job) return;
  const timestamp = nowIso();
  await updateJobAndLog(
    job,
    {
      status: "queued",
      attempts: 0,
      nextAttemptAt: timestamp,
      updatedAt: timestamp,
      lastError: null,
    },
    { status: "queued", attempts: 0, updatedAt: timestamp, errorMessage: null },
  );
  void drainWhatsAppQueue();
}

export async function removeWhatsAppQueueItem(id: string): Promise<void> {
  await db.whatsappQueue.delete(id);
}

export function queueLogStatus(status: WhatsAppQueueItem["status"]): WhatsAppLogStatus {
  return logStatusForQueue(status);
}
