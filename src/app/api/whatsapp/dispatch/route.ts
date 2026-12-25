import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  whatsappErrorResponse,
} from "@/lib/whatsapp/server-auth";
import {
  noStoreJson,
  requireSameOrigin,
  whatsappServerErrorResponse,
} from "@/lib/whatsapp/meta/route-utils";
import { dispatchWhatsAppMessage } from "@/lib/whatsapp/whatsappDispatcher";
import { isWhatsAppPurpose } from "@/lib/whatsapp/meta/templates";
import { normalizePhoneE164 } from "@/lib/whatsapp/phone";
import { WhatsAppServerError } from "@/lib/whatsapp/meta/errors";
import type {
  WhatsAppDispatchInput,
  WhatsAppMessageKind,
  WhatsAppPurpose,
  WhatsAppRecipientType,
} from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function requiredString(value: unknown, key: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new WhatsAppServerError(400, "INVALID_DISPATCH_INPUT", `El campo ${key} es obligatorio.`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(request: NextRequest): Promise<Response> {
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return whatsappErrorResponse(400, "INVALID_BODY", "No se pudo leer el contenido de la solicitud.");
  }
  if (raw.length > 12 * 1024 * 1024) {
    return whatsappErrorResponse(413, "BODY_TOO_LARGE", "El contenido supera el máximo permitido.");
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not-object");
    body = parsed as Record<string, unknown>;
  } catch {
    return whatsappErrorResponse(400, "INVALID_JSON", "El cuerpo de la solicitud no es JSON válido.");
  }

  try {
    const messageKind = requiredString(body.messageKind, "messageKind") as WhatsAppMessageKind;
    if (!["text", "image", "document"].includes(messageKind)) {
      throw new WhatsAppServerError(400, "INVALID_MESSAGE_KIND", "El tipo de mensaje no es válido.");
    }
    const recipientType = requiredString(body.recipientType, "recipientType") as WhatsAppRecipientType;
    if (recipientType !== "customer" && recipientType !== "supplier") {
      throw new WhatsAppServerError(400, "INVALID_RECIPIENT_TYPE", "El tipo de destinatario no es válido.");
    }
    const purpose = requiredString(body.purpose, "purpose");
    if (!isWhatsAppPurpose(purpose)) {
      throw new WhatsAppServerError(400, "INVALID_PURPOSE", "El caso de uso del mensaje no es válido.");
    }
    const to = normalizePhoneE164(requiredString(body.to, "to"));
    const input: WhatsAppDispatchInput = {
      logId: requiredString(body.logId, "logId"),
      jobId: requiredString(body.jobId, "jobId"),
      to,
      recipientType,
      recipientName: optionalString(body.recipientName),
      messageKind,
      purpose: purpose as WhatsAppPurpose,
      relatedEntityType: optionalString(body.relatedEntityType),
      relatedEntityId: optionalString(body.relatedEntityId),
      text: optionalString(body.text) ?? undefined,
      imageBase64: optionalString(body.imageBase64) ?? undefined,
      imageMimeType: optionalString(body.imageMimeType) ?? undefined,
      caption: optionalString(body.caption) ?? undefined,
      documentBase64: optionalString(body.documentBase64) ?? undefined,
      documentMimeType: optionalString(body.documentMimeType) ?? undefined,
      fileName: optionalString(body.fileName) ?? undefined,
      templateParams: Array.isArray(body.templateParams)
        ? body.templateParams.filter((value): value is string => typeof value === "string").map((value) => value.trim())
        : undefined,
      messageId: optionalString(body.messageId) ?? undefined,
      logCreatedAt: optionalString(body.logCreatedAt) ?? undefined,
    };
    if (messageKind === "text" && !input.text) {
      throw new WhatsAppServerError(400, "INVALID_MESSAGE", "Falta el texto del mensaje.");
    }
    if (messageKind === "image" && (!input.imageBase64 || !input.imageMimeType)) {
      throw new WhatsAppServerError(400, "INVALID_MESSAGE", "Falta la imagen del mensaje.");
    }
    if (messageKind === "document" && (!input.documentBase64 || !input.fileName)) {
      throw new WhatsAppServerError(400, "INVALID_MESSAGE", "Falta el documento del mensaje.");
    }

    const result = await dispatchWhatsAppMessage(input, actor);
    return noStoreJson(result, 200, { "X-WA-Provider": result.provider });
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
