export type WhatsAppRecipientType = "customer" | "supplier";
export type WhatsAppMessageKind = "text" | "image" | "document";
export type WhatsAppProvider = "baileys" | "meta";
export type WhatsAppPurpose =
  | "ticket_venta"
  | "pedido_proveedor"
  | "cmr_recepcion"
  | "recordatorio_pago"
  | "otro";
export type WhatsAppDeliveryStatus =
  | "unknown"
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed";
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
  purpose?: WhatsAppPurpose;
  templateParams?: string[];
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
  provider?: WhatsAppProvider;
  purpose?: WhatsAppPurpose;
  waMessageId?: string | null;
  metaMessageId?: string | null;
  templateName?: string | null;
  templateCategory?: string | null;
  deliveryStatus?: WhatsAppDeliveryStatus;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  sentAt?: string | null;
  /** True when the remote row is maintained by the server/webhook (Meta). */
  serverManaged?: boolean;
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

export interface WhatsAppMetaPublicConfig {
  phoneNumberId: string | null;
  wabaId: string | null;
  businessPhoneE164: string | null;
  displayPhone: string | null;
  verifiedName: string | null;
  configured: boolean;
  configuredAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasVerifyToken: boolean;
}

export interface WhatsAppConfigPublic {
  mode: WhatsAppProvider;
  meta: WhatsAppMetaPublicConfig;
  baileysEnabledByBuild: boolean;
  metaEnabledByBuild: boolean;
  encryptionKeyConfigured: boolean;
  serviceRoleConfigured: boolean;
  webhookUrl: string | null;
  graphVersion: string;
}

export interface WhatsAppTemplate {
  id: string;
  wabaId: string;
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  status: string;
  purpose: WhatsAppPurpose | null;
  components: unknown[];
  rejectedReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WhatsAppDispatchInput {
  logId: string;
  jobId: string;
  to: string;
  recipientType: WhatsAppRecipientType;
  recipientName?: string | null;
  messageKind: WhatsAppMessageKind;
  purpose: WhatsAppPurpose;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  text?: string;
  imageBase64?: string;
  imageMimeType?: string;
  caption?: string;
  documentBase64?: string;
  documentMimeType?: string;
  fileName?: string;
  templateParams?: string[];
  messageId?: string;
  logCreatedAt?: string;
}

export interface WhatsAppDispatchResult {
  ok: true;
  provider: WhatsAppProvider;
  messageId: string;
  channel: "freeform" | "template";
  templateName?: string | null;
  templateCategory?: string | null;
  deliveryStatus?: WhatsAppDeliveryStatus;
  logId?: string;
}

export interface WhatsAppRouteInfo {
  mode: WhatsAppProvider;
  provider: WhatsAppProvider;
  channel: "freeform" | "template";
  allowed: boolean;
  windowOpen: boolean;
  templateName?: string | null;
  templateCategory?: string | null;
  reason?: string | null;
  costHint?: string | null;
  graphVersion?: string;
}

export interface WhatsAppRemoteLogStatus {
  logId: string;
  provider: WhatsAppProvider;
  status: WhatsAppLogStatus;
  deliveryStatus?: WhatsAppDeliveryStatus | null;
  metaMessageId?: string | null;
  templateName?: string | null;
  templateCategory?: string | null;
  errorMessage?: string | null;
  updatedAt?: string | null;
}
