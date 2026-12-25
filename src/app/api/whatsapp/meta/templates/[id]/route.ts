import { NextRequest, NextResponse } from "next/server";
import {
  authenticateWhatsAppAdmin,
  noStoreJson,
  readJsonObject,
  requireAdminActor,
  whatsappServerErrorResponse,
} from "@/lib/whatsapp/meta/route-utils";
import {
  isTemplateCategory,
  isWhatsAppPurpose,
  mapTemplateRow,
  type TemplateDbRow,
} from "@/lib/whatsapp/meta/templates";
import { getWhatsAppAdminClient, writeWhatsAppAudit } from "@/lib/whatsapp/meta/server";
import {
  isMetaConfigStored,
  loadWhatsAppConfigRow,
  metaGraphConfigFromRow,
} from "@/lib/whatsapp/meta/config";
import { updateMetaTemplate } from "@/lib/whatsapp/metaWhatsAppService";
import { WhatsAppServerError } from "@/lib/whatsapp/meta/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<Response> {
  const actor = await authenticateWhatsAppAdmin(request);
  if (actor instanceof NextResponse) return actor;
  const admin = requireAdminActor(request, actor);
  if (admin instanceof NextResponse) return admin;

  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (body instanceof NextResponse) return body;

  try {
    const hasPurpose = Object.prototype.hasOwnProperty.call(body, "purpose");
    const hasEdit = body.components !== undefined || body.category !== undefined;
    if (!hasPurpose && !hasEdit) {
      throw new WhatsAppServerError(400, "NO_CHANGES", "No se recibieron cambios para la plantilla.");
    }
    let purpose: string | null | undefined;
    if (hasPurpose) {
      if (body.purpose !== null && !isWhatsAppPurpose(body.purpose)) {
        throw new WhatsAppServerError(400, "INVALID_TEMPLATE_PURPOSE", "El caso de uso de la plantilla no es válido.");
      }
      purpose = body.purpose === null ? null : (body.purpose as string);
    }

    const client = getWhatsAppAdminClient();
    if (!client) {
      throw new WhatsAppServerError(503, "SUPABASE_SERVICE_ROLE_MISSING", "Falta SUPABASE_SERVICE_ROLE_KEY.");
    }

    let category: "UTILITY" | "MARKETING" | "AUTHENTICATION" | undefined;
    let components: unknown[] | undefined;
    if (hasEdit) {
      if (!isTemplateCategory(body.category)) {
        throw new WhatsAppServerError(400, "INVALID_TEMPLATE_CATEGORY", "La categoría debe ser UTILITY, MARKETING o AUTHENTICATION.");
      }
      if (!Array.isArray(body.components) || body.components.length === 0) {
        throw new WhatsAppServerError(400, "INVALID_TEMPLATE_COMPONENTS", "La plantilla debe incluir componentes.");
      }
      if (!body.components.some((component) => {
        if (!component || typeof component !== "object") return false;
        const item = component as { type?: unknown; text?: unknown };
        return String(item.type ?? "").toUpperCase() === "BODY" && typeof item.text === "string" && item.text.trim().length > 0;
      })) {
        throw new WhatsAppServerError(400, "INVALID_TEMPLATE_COMPONENTS", "La plantilla debe incluir un componente BODY con texto.");
      }
      category = body.category;
      components = body.components;
    }

    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (hasPurpose) update.purpose = purpose;

    if (hasEdit && category && components) {
      const row = await loadWhatsAppConfigRow();
      if (!row || !isMetaConfigStored(row)) {
        throw new WhatsAppServerError(503, "META_NOT_CONFIGURED", "Configura Meta Cloud API antes de editar plantillas.");
      }
      const config = metaGraphConfigFromRow(row);
      const result = await updateMetaTemplate(config, id, { category, components });
      update.category = result.category ?? category;
      update.components_json = components;
      update.status = "PENDING";
      update.rejected_reason = null;
    }

    const { data, error } = await client
      .from("whatsapp_templates")
      .update(update)
      .eq("id", id)
      .select("id,waba_id,name,language,category,status,purpose,components_json,rejected_reason,created_at,updated_at")
      .maybeSingle();
    if (error) {
      throw new WhatsAppServerError(503, "WHATSAPP_TEMPLATE_UPDATE_FAILED", `No se pudo actualizar la plantilla: ${error.message}`);
    }
    if (!data) {
      throw new WhatsAppServerError(404, "WHATSAPP_TEMPLATE_NOT_FOUND", "La plantilla no existe en el catálogo local. Sincroniza plantillas.");
    }
    await writeWhatsAppAudit({
      action: hasEdit ? "WHATSAPP_TEMPLATE_RESUBMITTED" : "WHATSAPP_TEMPLATE_PURPOSE_ASSIGNED",
      entity: "whatsapp_template",
      entityId: id,
      actor,
      details: {
        name: data.name,
        language: data.language,
        purpose: data.purpose,
        category: data.category,
        ...(hasEdit ? { resubmitted: true } : {}),
      },
    });
    return noStoreJson({ template: mapTemplateRow(data as TemplateDbRow) });
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
