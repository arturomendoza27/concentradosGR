import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  whatsappErrorResponse,
} from "@/lib/whatsapp/server-auth";
import { noStoreJson, whatsappServerErrorResponse } from "@/lib/whatsapp/meta/route-utils";
import { getWhatsAppAdminClient } from "@/lib/whatsapp/meta/server";
import type { WhatsAppRemoteLogStatus } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<Response> {
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;
  const { id } = await context.params;

  try {
    const client = getWhatsAppAdminClient();
    if (!client) {
      return whatsappErrorResponse(503, "SUPABASE_SERVICE_ROLE_MISSING", "Falta SUPABASE_SERVICE_ROLE_KEY.");
    }
    const { data, error } = await client
      .from("whatsapp_logs")
      .select("id,user_id,provider,status,delivery_status,meta_message_id,template_name,template_category,error_message,updated_at")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      return whatsappErrorResponse(503, "WHATSAPP_LOG_UNAVAILABLE", `No se pudo leer el estado del envío: ${error.message}`);
    }
    if (!data) {
      return whatsappErrorResponse(404, "WHATSAPP_LOG_NOT_FOUND", "El envío no existe en el servidor.");
    }
    if (actor.role !== "ADMIN" && data.user_id !== actor.id) {
      return whatsappErrorResponse(403, "FORBIDDEN", "No tienes acceso a este envío.");
    }
    const result: WhatsAppRemoteLogStatus = {
      logId: data.id,
      provider: data.provider === "meta" ? "meta" : "baileys",
      status: data.status,
      deliveryStatus: data.delivery_status ?? null,
      metaMessageId: data.meta_message_id ?? null,
      templateName: data.template_name ?? null,
      templateCategory: data.template_category ?? null,
      errorMessage: data.error_message ?? null,
      updatedAt: data.updated_at ?? null,
    };
    return noStoreJson(result);
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
