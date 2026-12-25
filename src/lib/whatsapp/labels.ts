import type {
  WhatsAppLogStatus,
  WhatsAppMessageKind,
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
