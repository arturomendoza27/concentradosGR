import { getWhatsAppAdminClient } from "./server";
import { WhatsAppServerError } from "./errors";
import { tryNormalizePhoneE164 } from "../phone";
import type { WhatsAppDeliveryStatus } from "../types";

interface MetaErrorItem {
  code?: number;
  title?: string;
  message?: string;
  error_data?: { details?: string };
}

interface MetaStatus {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: MetaErrorItem[];
}

interface MetaMessage {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: {
    button_reply?: { title?: string };
    list_reply?: { title?: string };
  };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string; filename?: string };
  [key: string]: unknown;
}

interface MetaContact {
  wa_id?: string;
  profile?: { name?: string };
}

interface MetaChangeValue {
  messaging_product?: string;
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: MetaContact[];
  messages?: MetaMessage[];
  statuses?: MetaStatus[];
}

interface MetaChange {
  field?: string;
  value?: MetaChangeValue;
}

interface MetaEntry {
  id?: string;
  changes?: MetaChange[];
}

interface MetaWebhookPayload {
  object?: string;
  entry?: MetaEntry[];
}

interface StoredLogStatus {
  id: string;
  provider?: string | null;
  status?: string | null;
  delivery_status?: string | null;
}

function isRegression(current: string | null | undefined, next: WhatsAppDeliveryStatus): boolean {
  if (!current) return false;
  if (next === "failed") return current === "read";
  if (next === "sent") return current === "delivered" || current === "read";
  if (next === "delivered") return current === "read";
  return false;
}

function mapStatus(status: string): { status: "sent" | "delivered" | "failed"; deliveryStatus: WhatsAppDeliveryStatus } | null {
  if (status === "sent") return { status: "sent", deliveryStatus: "sent" };
  if (status === "delivered") return { status: "delivered", deliveryStatus: "delivered" };
  if (status === "read") return { status: "delivered", deliveryStatus: "read" };
  if (status === "failed") return { status: "failed", deliveryStatus: "failed" };
  return null;
}

function errorText(errors: MetaErrorItem[] | undefined): string | null {
  if (!errors || errors.length === 0) return null;
  return errors
    .map((error) => error.error_data?.details || error.title || error.message || (error.code ? `Error ${error.code}` : "Error de Meta"))
    .filter(Boolean)
    .join(" · ")
    .slice(0, 2_000);
}

function messageTimestamp(value: string | undefined): string {
  if (!value) return new Date().toISOString();
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return new Date().toISOString();
  return new Date(seconds * 1000).toISOString();
}

function messageBody(message: MetaMessage): string | null {
  return (
    message.text?.body ??
    message.button?.text ??
    message.interactive?.button_reply?.title ??
    message.interactive?.list_reply?.title ??
    message.image?.caption ??
    message.video?.caption ??
    message.document?.caption ??
    message.document?.filename ??
    null
  );
}

async function findMetaLog(client: NonNullable<ReturnType<typeof getWhatsAppAdminClient>>, id: string): Promise<StoredLogStatus | null> {
  const byMeta = await client
    .from("whatsapp_logs")
    .select("id,provider,status,delivery_status")
    .eq("provider", "meta")
    .eq("meta_message_id", id)
    .maybeSingle();
  if (byMeta.data) return byMeta.data as StoredLogStatus;
  const byWa = await client
    .from("whatsapp_logs")
    .select("id,provider,status,delivery_status")
    .eq("provider", "meta")
    .eq("wa_message_id", id)
    .maybeSingle();
  return (byWa.data as StoredLogStatus | null) ?? null;
}

async function applyStatus(client: NonNullable<ReturnType<typeof getWhatsAppAdminClient>>, status: MetaStatus): Promise<void> {
  if (!status.id || !status.status) return;
  const mapped = mapStatus(status.status);
  if (!mapped) return;
  const log = await findMetaLog(client, status.id);
  if (!log) return;
  const current = log.delivery_status ?? log.status ?? null;
  if (isRegression(current, mapped.deliveryStatus)) return;
  const now = new Date().toISOString();
  await client
    .from("whatsapp_logs")
    .update({
      status: mapped.status,
      delivery_status: mapped.deliveryStatus,
      error_message: mapped.deliveryStatus === "failed" ? errorText(status.errors) : null,
      updated_at: now,
    })
    .eq("id", log.id);
}

async function storeInbound(
  client: NonNullable<ReturnType<typeof getWhatsAppAdminClient>>,
  value: MetaChangeValue,
  message: MetaMessage,
): Promise<void> {
  if (!message.from) return;
  const from = tryNormalizePhoneE164(message.from) ?? `+${message.from.replace(/\D/g, "")}`;
  const receivedAt = messageTimestamp(message.timestamp);
  const id = message.id ?? `${message.from}:${message.timestamp ?? Date.now()}:${message.type ?? "unknown"}`;
  const contactName = value.contacts?.find((contact) => contact.wa_id === message.from)?.profile?.name ?? null;
  const body = messageBody(message);
  await client.from("whatsapp_inbound_messages").upsert(
    {
      id,
      from_e164: from,
      contact_name: contactName,
      body,
      message_type: message.type ?? null,
      meta_message_id: message.id ?? null,
      received_at: receivedAt,
      raw_payload: message,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );

  const { data: contacts } = await client
    .from("contacts")
    .select("id,last_inbound_at")
    .eq("phone_e164", from);
  const receivedMs = new Date(receivedAt).getTime();
  const ids = (contacts ?? [])
    .filter((contact) => {
      if (!contact.last_inbound_at) return true;
      const lastMs = new Date(contact.last_inbound_at).getTime();
      return !Number.isFinite(lastMs) || lastMs < receivedMs;
    })
    .map((contact) => contact.id);
  if (ids.length > 0) {
    await client.from("contacts").update({ last_inbound_at: receivedAt }).in("id", ids);
  }
}

export interface MetaWebhookResult {
  statuses: number;
  messages: number;
}

export async function processMetaWebhook(
  payload: unknown,
  options: { phoneNumberId?: string | null } = {},
): Promise<MetaWebhookResult> {
  const client = getWhatsAppAdminClient();
  if (!client) {
    throw new WhatsAppServerError(503, "SUPABASE_SERVICE_ROLE_MISSING", "Falta SUPABASE_SERVICE_ROLE_KEY para procesar el webhook.");
  }
  const data = payload as MetaWebhookPayload;
  if (!data || data.object !== "whatsapp_business_account" || !Array.isArray(data.entry)) {
    return { statuses: 0, messages: 0 };
  }
  let statuses = 0;
  let messages = 0;
  for (const entry of data.entry) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const value = change.value;
      if (!value) continue;
      if (options.phoneNumberId && value.metadata?.phone_number_id && value.metadata.phone_number_id !== options.phoneNumberId) {
        continue;
      }
      for (const status of value.statuses ?? []) {
        await applyStatus(client, status);
        statuses += 1;
      }
      for (const message of value.messages ?? []) {
        await storeInbound(client, value, message);
        messages += 1;
      }
    }
  }
  return { statuses, messages };
}
