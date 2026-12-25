export type WhatsAppRecipientType = "customer" | "supplier";
export type WhatsAppMessageKind = "text" | "image" | "document";
export type WhatsAppQueueStatus = "queued" | "sending" | "sent" | "failed";
export type WhatsAppLogStatus = "queued" | "sent" | "delivered" | "failed";
export type WhatsAppSessionStatus =
  | "disconnected"
  | "connecting"
  | "waiting_qr"
  | "connected"
  | "logged_out"
  | "error";

export interface WhatsAppSessionState {
  status: WhatsAppSessionStatus;
  phoneNumber: string | null;
  pushName: string | null;
  linkedAt: string | null;
  qr: string | null;
  qrUpdatedAt: string | null;
  lastError: string | null;
  updatedAt: string;
  retryAfterMs?: number | null;
}

export interface WhatsAppQueuePayload {
  text?: string;
  caption?: string;
  imageBase64?: string;
  imageMimeType?: string;
  documentBase64?: string;
  documentMimeType?: string;
  fileName?: string;
}

export interface Contact {
  id: string;
  phoneE164: string;
  name?: string | null;
  type: WhatsAppRecipientType;
  whatsappOptIn: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WhatsAppQueueItem {
  id: string;
  kind: WhatsAppMessageKind;
  to: string;
  recipientType: WhatsAppRecipientType;
  recipientName?: string | null;
  contactId: string;
  payload: WhatsAppQueuePayload;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  status: WhatsAppQueueStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
  sentAt?: string | null;
  waMessageId?: string | null;
  lastError?: string | null;
  userId: string;
  userName: string;
}

export interface WhatsAppLog {
  id: string;
  jobId: string;
  userId: string;
  userName: string;
  recipientType: WhatsAppRecipientType;
  recipientPhone: string;
  recipientName?: string | null;
  messageKind: WhatsAppMessageKind;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  status: WhatsAppLogStatus;
  attempts: number;
  waMessageId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  sentAt?: string | null;
}

export interface WhatsAppSendResponse {
  ok: true;
  messageId: string;
  status: "sent";
  to: string;
  timestamp: string;
}

export interface WhatsAppDeliveryResponse {
  messageId: string;
  status: "queued" | "sent" | "delivered" | "read" | "played" | "failed" | "unknown";
}
