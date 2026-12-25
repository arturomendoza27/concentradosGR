import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  isSameOriginWhatsAppRequest,
  whatsappErrorResponse,
} from "@/lib/whatsapp/server-auth";
import { renderWhatsAppPreview, type WhatsAppPreviewInput } from "@/lib/whatsapp/og-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface UnknownRecord {
  [key: string]: unknown;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!cleaned || cleaned.length > max) return null;
  return cleaned;
}

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null || value === "") return undefined;
  return text(value, max);
}

function parsePreview(body: unknown): WhatsAppPreviewInput | string {
  if (!body || typeof body !== "object") return "El cuerpo debe ser un objeto JSON.";
  const record = body as UnknownRecord;
  const kind = record.kind === "ticket" || record.kind === "order" ? record.kind : null;
  if (!kind) return "kind debe ser 'ticket' u 'order'.";
  const businessName = text(record.businessName, 120);
  const title = text(record.title, 160);
  const totalLabel = text(record.totalLabel, 120);
  const totalValue = text(record.totalValue, 120);
  if (!businessName || !title || !totalLabel || !totalValue) {
    return "Faltan businessName, title, totalLabel o totalValue.";
  }
  const businessSubtitle = optionalText(record.businessSubtitle, 160);
  const subtitle = optionalText(record.subtitle, 200);
  const meta = optionalText(record.meta, 240);
  const footer = optionalText(record.footer, 260);
  if (businessSubtitle === null || subtitle === null || meta === null || footer === null) {
    return "Uno de los textos opcionales es demasiado largo o inválido.";
  }
  if (!Array.isArray(record.items) || record.items.length === 0 || record.items.length > 20) {
    return "items debe tener entre 1 y 20 líneas.";
  }
  const items: WhatsAppPreviewInput["items"] = [];
  for (const raw of record.items) {
    if (!raw || typeof raw !== "object") return "Cada ítem debe ser un objeto.";
    const item = raw as UnknownRecord;
    const name = text(item.name, 160);
    const amount = text(item.amount, 100);
    const detail = optionalText(item.detail, 200);
    if (!name || !amount || detail === null) return "Cada ítem requiere name y amount válidos.";
    items.push({ name, amount, ...(detail ? { detail } : {}) });
  }
  return {
    kind,
    businessName,
    ...(businessSubtitle ? { businessSubtitle } : {}),
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(meta ? { meta } : {}),
    items,
    totalLabel,
    totalValue,
    ...(footer ? { footer } : {}),
  };
}

/**
 * POST JSON -> PNG (next/og / Satori). This is an authenticated server-side
 * image generation example. The app's ticket and order images are generated on
 * a Canvas before queueing so they remain available offline.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!isSameOriginWhatsAppRequest(request)) {
    return whatsappErrorResponse(403, "ORIGIN_NOT_ALLOWED", "Origen no permitido.");
  }
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return whatsappErrorResponse(400, "INVALID_BODY", "El cuerpo no es un JSON válido.");
  }
  const preview = parsePreview(body);
  if (typeof preview === "string") {
    return whatsappErrorResponse(400, "INVALID_BODY", preview);
  }
  try {
    return renderWhatsAppPreview(preview);
  } catch {
    return whatsappErrorResponse(500, "IMAGE_RENDER_FAILED", "No se pudo generar la imagen del ticket o pedido.");
  }
}
