import { NextRequest, NextResponse } from "next/server";
import {
  authenticateWhatsAppAdmin,
  noStoreJson,
  requireAdminActor,
  whatsappServerErrorResponse,
} from "@/lib/whatsapp/meta/route-utils";
import {
  isMetaConfigStored,
  loadWhatsAppConfigRow,
  metaGraphConfigFromRow,
} from "@/lib/whatsapp/meta/config";
import { syncWhatsAppTemplates } from "@/lib/whatsapp/meta/templates";
import { listMetaTemplates } from "@/lib/whatsapp/metaWhatsAppService";
import { WhatsAppServerError } from "@/lib/whatsapp/meta/errors";
import { writeWhatsAppAudit } from "@/lib/whatsapp/meta/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest): Promise<Response> {
  const actor = await authenticateWhatsAppAdmin(request);
  if (actor instanceof NextResponse) return actor;
  const admin = requireAdminActor(request, actor);
  if (admin instanceof NextResponse) return admin;

  try {
    const row = await loadWhatsAppConfigRow();
    if (!row || !isMetaConfigStored(row)) {
      throw new WhatsAppServerError(503, "META_NOT_CONFIGURED", "Configura Meta Cloud API antes de sincronizar plantillas.");
    }
    const config = metaGraphConfigFromRow(row);
    const metaTemplates = await listMetaTemplates(config);
    const templates = await syncWhatsAppTemplates(config.wabaId, metaTemplates);
    await writeWhatsAppAudit({
      action: "WHATSAPP_TEMPLATES_SYNCED",
      entity: "whatsapp_templates",
      entityId: config.wabaId,
      actor,
      details: { count: metaTemplates.length },
    });
    return noStoreJson({ templates });
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
