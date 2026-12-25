export type WhatsAppSessionStatus =
  | "disconnected"
  | "connecting"
  | "waiting_qr"
  | "connected"
  | "logged_out"
  | "error";

export interface WhatsAppSessionSnapshot {
  status: WhatsAppSessionStatus;
  phoneNumber: string | null;
  pushName: string | null;
  linkedAt: string | null;
  /** QR payload from Baileys. Only admin-facing endpoints may return it. */
  qr: string | null;
  qrUpdatedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface MessageDeliveryStatus {
  messageId: string;
  status: "queued" | "sent" | "delivered" | "read" | "played" | "failed" | "unknown";
}
