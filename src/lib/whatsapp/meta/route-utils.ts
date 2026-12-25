import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  isSameOriginWhatsAppRequest,
  whatsappErrorResponse,
  type WhatsAppActor,
} from "../server-auth";
import { WhatsAppServerError } from "./errors";

export function noStoreJson<T>(value: T, status = 200, headers?: HeadersInit): NextResponse<T> {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

export function whatsappServerErrorResponse(error: unknown): NextResponse {
  if (error instanceof WhatsAppServerError) {
    const headers: Record<string, string> = {};
    if (error.provider) headers["X-WA-Provider"] = error.provider;
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.statusCode, headers: { "Cache-Control": "no-store", ...headers } },
    );
  }
  console.error("[whatsapp-meta] unexpected error", error);
  return whatsappErrorResponse(500, "WHATSAPP_INTERNAL_ERROR", "Ocurrió un error interno al procesar la solicitud.");
}

export async function authenticateWhatsAppAdmin(
  request: NextRequest,
): Promise<WhatsAppActor | NextResponse> {
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;
  if (actor.role !== "ADMIN") {
    return whatsappErrorResponse(403, "FORBIDDEN", "Solo el dueño puede administrar la configuración de WhatsApp.");
  }
  return actor;
}

export function requireAdminActor(
  request: NextRequest,
  actor: WhatsAppActor | NextResponse,
): WhatsAppActor | NextResponse {
  if (actor instanceof NextResponse) return actor;
  if (actor.role !== "ADMIN") {
    return whatsappErrorResponse(403, "FORBIDDEN", "Solo el dueño puede administrar la configuración de WhatsApp.");
  }
  if (!isSameOriginWhatsAppRequest(request)) {
    return whatsappErrorResponse(403, "ORIGIN_NOT_ALLOWED", "Origen no permitido.");
  }
  return actor;
}

export function requireSameOrigin(request: NextRequest): NextResponse | null {
  if (!isSameOriginWhatsAppRequest(request)) {
    return whatsappErrorResponse(403, "ORIGIN_NOT_ALLOWED", "Origen no permitido.");
  }
  return null;
}

export async function readJsonObject(request: NextRequest): Promise<Record<string, unknown> | NextResponse> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return whatsappErrorResponse(400, "INVALID_JSON", "El cuerpo de la solicitud no es JSON válido.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return whatsappErrorResponse(400, "INVALID_BODY", "El cuerpo de la solicitud debe ser un objeto JSON.");
  }
  return parsed as Record<string, unknown>;
}

export function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
