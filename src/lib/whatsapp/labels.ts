import type {
  WhatsAppLogStatus,
  WhatsAppMessageKind,
  WhatsAppProvider,
  WhatsAppPurpose,
  WhatsAppQueueStatus,
  WhatsAppRecipientType,
  WhatsAppSessionStatus,
} from "./types";

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "amber" | "forest" | "outline";

export const WHATSAPP_SESSION_LABELS: Record<WhatsAppSessionStatus, string> = {
  disconnected: "No vinculado",
  connecting: "Conectando…",
  waiting_qr: "Esperando escaneo",
  connected: "Conectado",
  logged_out: "Sesión cerrada",
  error: "Requiere atención",
};

export const WHATSAPP_SESSION_TONES: Record<WhatsAppSessionStatus, BadgeTone> = {
  disconnected: "neutral",
  connecting: "warning",
  waiting_qr: "warning",
  connected: "success",
  logged_out: "danger",
  error: "danger",
};

export const WHATSAPP_QUEUE_LABELS: Record<WhatsAppQueueStatus, string> = {
  queued: "En cola",
  sending: "Enviando",
  sent: "Enviado",
  failed: "Falló",
};

export const WHATSAPP_QUEUE_TONES: Record<WhatsAppQueueStatus, BadgeTone> = {
  queued: "warning",
  sending: "info",
  sent: "success",
  failed: "danger",
};

export const WHATSAPP_LOG_LABELS: Record<WhatsAppLogStatus, string> = {
  queued: "En cola",
  sent: "Enviado",
  delivered: "Entregado",
  failed: "Falló",
};

export const WHATSAPP_LOG_TONES: Record<WhatsAppLogStatus, BadgeTone> = {
  queued: "warning",
  sent: "info",
  delivered: "success",
  failed: "danger",
};

export const WHATSAPP_KIND_LABELS: Record<WhatsAppMessageKind, string> = {
  text: "Texto",
  image: "Imagen",
  document: "Documento",
};

export const WHATSAPP_RECIPIENT_LABELS: Record<WhatsAppRecipientType, string> = {
  customer: "Cliente",
  supplier: "Proveedor",
};

export const WHATSAPP_PROVIDER_LABELS: Record<WhatsAppProvider, string> = {
  baileys: "Dispositivo vinculado (Baileys)",
  meta: "Meta Cloud API (oficial)",
};

export const WHATSAPP_PURPOSE_LABELS: Record<WhatsAppPurpose, string> = {
  ticket_venta: "Ticket de venta",
  pedido_proveedor: "Pedido a proveedor",
  cmr_recepcion: "CMR / recepción",
  recordatorio_pago: "Recordatorio de pago",
  otro: "Otro",
};

export const WHATSAPP_TEMPLATE_STATUS_TONES: Record<string, BadgeTone> = {
  APPROVED: "success",
  PENDING: "warning",
  REJECTED: "danger",
  PAUSED: "warning",
  DISABLED: "danger",
  DELETED: "neutral",
};
