import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  type WhatsAppActor,
} from "@/lib/whatsapp/server-auth";
import {
  decryptMetaConfig,
  isEncryptionKeyConfigured,
  isMetaConfigStored,
  loadPublicWhatsAppConfig,
  loadWhatsAppConfigRow,
  markMetaConfigError,
  markMetaConfigHealthy,
} from "@/lib/whatsapp/meta/config";
import {
  getWhatsAppAdminClient,
  writeWhatsAppAudit,
} from "@/lib/whatsapp/meta/server";
import { getMetaPhoneNumberInfo } from "@/lib/whatsapp/metaWhatsAppService";
import { WhatsAppServerError } from "@/lib/whatsapp/meta/errors";
import {
  noStoreJson,
  requireAdminActor,
  whatsappServerErrorResponse,
} from "@/lib/whatsapp/meta/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function adminActor(request: NextRequest): Promise<WhatsAppActor | NextResponse> {
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;
  if (actor.role !== "ADMIN") {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Solo el dueño puede probar la configuración de WhatsApp." } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  return actor;
}

export async function POST(request: NextRequest): Promise<Response> {
  const actor = await adminActor(request);
  if (actor instanceof NextResponse) return actor;
  const admin = requireAdminActor(request, actor);
  if (admin instanceof NextResponse) return admin;

  try {
    if (!getWhatsAppAdminClient()) {
      throw new WhatsAppServerError(503, "SUPABASE_SERVICE_ROLE_MISSING", "Falta SUPABASE_SERVICE_ROLE_KEY.");
    }
    if (!isEncryptionKeyConfigured()) {
      throw new WhatsAppServerError(503, "ENCRYPTION_KEY_MISSING", "Falta ENCRYPTION_KEY.");
    }
    const row = await loadWhatsAppConfigRow();
    if (!row || !isMetaConfigStored(row)) {
      throw new WhatsAppServerError(400, "META_NOT_CONFIGURED", "Guarda las credenciales de Meta antes de probar la conexión.");
    }
    const decrypted = decryptMetaConfig(row);
    try {
      const info = await getMetaPhoneNumberInfo({
        phoneNumberId: decrypted.phoneNumberId,
        wabaId: decrypted.wabaId,
        accessToken: decrypted.accessToken,
        graphVersion: decrypted.graphVersion,
        graphBaseUrl: decrypted.graphBaseUrl,
      });
      await markMetaConfigHealthy();
      const client = getWhatsAppAdminClient();
      if (client) {
        await client
          .from("whatsapp_config")
          .update({
            meta_display_phone: info.displayPhoneNumber,
            meta_verified_name: info.verifiedName,
            meta_configured_at: new Date().toISOString(),
          })
          .eq("id", "default");
      }
      await writeWhatsAppAudit({
        action: "WHATSAPP_META_CONNECTION_TESTED",
        entity: "whatsapp_config",
        entityId: "default",
        actor,
        details: { phoneNumberId: decrypted.phoneNumberId, success: true },
      });
      return noStoreJson(await loadPublicWhatsAppConfig());
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo validar la conexión con Meta.";
      await markMetaConfigError(message);
      return whatsappServerErrorResponse(error);
    }
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
