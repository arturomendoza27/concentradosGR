"use client";

import { db } from "@/lib/db/db";
import { useAuthStore } from "@/lib/auth/auth-store";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { newId } from "@/lib/domain/ids";
import {
  dispatchWhatsAppMessage,
  getWhatsAppMessageStatus,
  getWhatsAppRemoteLogStatus,
  isWhatsAppEnabled,
  WhatsAppApiError,
} from "./api";
import { contactIdFor, normalizePhoneE164 } from "./phone";
import type {
  Contact,
  WhatsAppDispatchResult,
  WhatsAppDeliveryStatus,
  WhatsAppLog,
  WhatsAppLogStatus,
  WhatsAppMessageKind,
  WhatsAppPurpose,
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
  /** Business flow that chooses the approved Meta template. */
  purpose?: WhatsAppPurpose;
  /** Ordered body variables for the approved template ({{1}}, {{2}}, ...). */
  templateParams?: string[];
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
  purpose?: WhatsAppPurpose;
  templateParams?: string[];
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

function normalizeTemplateParams(value: string[] | undefined): string[] | undefined {
  if (!value) return undefined;
  return value.slice(0, 10).map((item) => String(item ?? "").trim().slice(0, 1_024));
}

function providerMetadataFromError(error: WhatsAppApiError | null): Partial<WhatsAppLog> {
  if (!error?.provider) return {};
  return {
    provider: error.provider,
    serverManaged: error.provider === "meta",
  };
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
  // Meta rows are written and updated by the server dispatcher/webhook. A
  // stale browser copy must never overwrite a delivered/read status.
  if (log.provider !== "baileys" || log.serverManaged) return;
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
        provider: "baileys",
        purpose: log.purpose ?? "otro",
        status: log.status,
        delivery_status: log.deliveryStatus ?? null,
        attempts: log.attempts,
        wa_message_id: log.waMessageId ?? null,
        meta_message_id: log.metaMessageId ?? null,
        template_name: log.templateName ?? null,
        template_category: log.templateCategory ?? null,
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
  const purpose = input.purpose ?? "otro";
  const templateParams = normalizeTemplateParams(input.templateParams);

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
      purpose,
      templateParams,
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
      purpose,
      status: "queued",
      deliveryStatus: "queued",
      attempts: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await db.whatsappLogs.put(log);
  });

  void syncContactToSupabase(contact);
  // The remote log is written by the server dispatcher. Baileys logs are
  // synced after the dispatcher identifies the active provider.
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
    purpose: input.purpose,
    templateParams: input.templateParams,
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
    purpose: input.purpose,
    templateParams: input.templateParams,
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
    purpose: input.purpose,
    templateParams: input.templateParams,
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

async function sendQueuedJob(
  job: WhatsAppQueueItem,
  log: WhatsAppLog,
): Promise<WhatsAppDispatchResult> {
  if (job.kind === "text" && !job.payload.text) {
    throw new WhatsAppApiError(400, "INVALID_BODY", "El mensaje está vacío.");
  }
  if (job.kind === "image" && !job.payload.imageBase64) {
    throw new WhatsAppApiError(400, "INVALID_BODY", "La imagen del mensaje está vacía.");
  }
  if (job.kind === "document" && (!job.payload.documentBase64 || !job.payload.fileName)) {
    throw new WhatsAppApiError(400, "INVALID_BODY", "El documento del mensaje está incompleto.");
  }
  return dispatchWhatsAppMessage({
    logId: log.id,
    jobId: job.id,
    to: job.to,
    recipientType: job.recipientType,
    recipientName: job.recipientName ?? null,
    messageKind: job.kind,
    purpose: job.purpose ?? "otro",
    relatedEntityType: job.relatedEntityType ?? null,
    relatedEntityId: job.relatedEntityId ?? null,
    text: job.payload.text,
    imageBase64: job.payload.imageBase64,
    imageMimeType: job.payload.imageMimeType,
    caption: job.payload.caption,
    documentBase64: job.payload.documentBase64,
    documentMimeType: job.payload.documentMimeType,
    fileName: job.payload.fileName,
    templateParams: job.templateParams,
    messageId: job.id,
    logCreatedAt: log.createdAt,
  });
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
      const currentLog = await db.whatsappLogs.where("jobId").equals(job.id).first();
      if (!currentLog) {
        throw new WhatsAppApiError(500, "LOG_MISSING", "No se encontró el registro local del envío.");
      }
      const result = await sendQueuedJob(job, currentLog);
      const messageId = result.messageId;
      const sentAt = nowIso();
      await updateJobAndLog(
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
          provider: result.provider,
          serverManaged: result.provider === "meta",
          metaMessageId: result.provider === "meta" ? result.messageId : null,
          templateName: result.templateName ?? null,
          templateCategory: result.templateCategory ?? null,
          deliveryStatus: result.deliveryStatus ?? "sent",
          errorMessage: null,
        },
      );
      const contact = await db.contacts.get(job.contactId);
      if (contact) void syncContactToSupabase(contact);
      sent += 1;
    } catch (error) {
      const apiError = error instanceof WhatsAppApiError ? error : null;
      const message = asErrorMessage(error);
      const updatedAt = nowIso();
      const attempts = job.attempts;
      const failureMetadata: Partial<WhatsAppLog> = {
        ...providerMetadataFromError(apiError),
        deliveryStatus: "failed",
      };

      if (apiError?.status === 429 || apiError?.code === "RATE_LIMITED") {
        await updateJobAndLog(
          job,
          {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + (apiError.retryAfterMs ?? 60_000)).toISOString(),
            updatedAt,
            lastError: message,
          },
          { status: "queued", updatedAt, errorMessage: message, ...failureMetadata },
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
          { status: "queued", updatedAt, errorMessage: message, ...failureMetadata },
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
          { status: "queued", updatedAt, errorMessage: message, ...failureMetadata },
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
          { status: "queued", updatedAt, errorMessage: message, ...failureMetadata },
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
          { status: "failed", updatedAt, errorMessage: message, ...failureMetadata },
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
          { status: "failed", attempts: nextAttempts, updatedAt, errorMessage: message, ...failureMetadata },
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
        { status: "queued", attempts: nextAttempts, updatedAt, errorMessage: message, ...failureMetadata },
      );
      break;
    }
  }

  return { processed, sent, failed, queued: await countQueued() };
}

/** Poll the active provider for delivery receipts of recently sent messages. */
export async function refreshWhatsAppDeliveryStatuses(limit = 25): Promise<number> {
  if (!isWhatsAppEnabled()) return 0;
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;

  const recent = await db.whatsappLogs.where("status").anyOf(["sent", "delivered"]).toArray();
  const candidates = recent
    .filter((log) => {
      if (log.provider === "meta") return log.deliveryStatus !== "read";
      return Boolean(log.waMessageId) && log.status === "sent";
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);

  let updated = 0;
  for (const log of candidates) {
    if (log.provider === "meta") {
      try {
        const remote = await getWhatsAppRemoteLogStatus(log.id);
        const nextDelivery = remote.deliveryStatus ?? log.deliveryStatus;
        const changed =
          remote.status !== log.status ||
          nextDelivery !== log.deliveryStatus ||
          (remote.metaMessageId ?? null) !== (log.metaMessageId ?? null);
        if (!changed) continue;
        const timestamp = nowIso();
        const patch: Partial<WhatsAppLog> = {
          provider: "meta",
          status: remote.status,
          deliveryStatus: nextDelivery ?? undefined,
          metaMessageId: remote.metaMessageId ?? log.metaMessageId ?? null,
          templateName: remote.templateName ?? log.templateName ?? null,
          templateCategory: remote.templateCategory ?? log.templateCategory ?? null,
          errorMessage: remote.status === "failed" ? remote.errorMessage ?? "Meta reportó un error de entrega." : null,
          updatedAt: timestamp,
          serverManaged: true,
        };
        await db.whatsappLogs.update(log.id, patch);
        updated += 1;
      } catch {
        // The remote log may not exist yet; it will be picked up on the next tick.
      }
      continue;
    }

    if (!log.waMessageId) continue;
    try {
      const delivery = await getWhatsAppMessageStatus(log.waMessageId);
      let nextStatus: WhatsAppLogStatus | null = null;
      let nextDelivery: WhatsAppDeliveryStatus | null = null;
      if (delivery.status === "delivered") {
        nextStatus = "delivered";
        nextDelivery = "delivered";
      } else if (delivery.status === "read" || delivery.status === "played") {
        nextStatus = "delivered";
        nextDelivery = "read";
      } else if (delivery.status === "failed") {
        nextStatus = "failed";
        nextDelivery = "failed";
      } else if (delivery.status === "sent") {
        nextStatus = "sent";
        nextDelivery = "sent";
      }
      if (!nextStatus) continue;
      if (nextStatus === log.status && nextDelivery === log.deliveryStatus) continue;
      const timestamp = nowIso();
      const errorMessage = nextStatus === "failed" ? "WhatsApp reportó un error de entrega." : null;
      const patch: Partial<WhatsAppLog> = {
        provider: "baileys",
        status: nextStatus,
        deliveryStatus: nextDelivery ?? undefined,
        updatedAt: timestamp,
        errorMessage,
      };
      await db.whatsappLogs.update(log.id, patch);
      void syncLogToSupabase({ ...log, ...patch });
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
