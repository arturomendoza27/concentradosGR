import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  whatsappErrorResponse,
} from "@/lib/whatsapp/server-auth";
import { noStoreJson, whatsappServerErrorResponse } from "@/lib/whatsapp/meta/route-utils";
import { getWhatsAppRouteInfo } from "@/lib/whatsapp/whatsappDispatcher";
import { isWhatsAppPurpose } from "@/lib/whatsapp/meta/templates";
import { normalizePhoneE164 } from "@/lib/whatsapp/phone";
import { WhatsAppServerError } from "@/lib/whatsapp/meta/errors";
import type { WhatsAppMessageKind } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;

  try {
    const toRaw = request.nextUrl.searchParams.get("to") ?? "";
    const purpose = request.nextUrl.searchParams.get("purpose") ?? "";
    const kind = request.nextUrl.searchParams.get("kind") ?? "text";
    if (!toRaw || !isWhatsAppPurpose(purpose)) {
      throw new WhatsAppServerError(400, "INVALID_ROUTE_INFO", "Faltan el teléfono o el caso de uso del mensaje.");
    }
    if (!["text", "image", "document"].includes(kind)) {
      throw new WhatsAppServerError(400, "INVALID_MESSAGE_KIND", "El tipo de mensaje no es válido.");
    }
    const to = normalizePhoneE164(toRaw);
    const info = await getWhatsAppRouteInfo(to, purpose, kind as WhatsAppMessageKind);
    return noStoreJson(info);
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
