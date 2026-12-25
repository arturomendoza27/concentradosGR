import { NextRequest, NextResponse } from "next/server";
import {
  authenticateWhatsAppAdmin,
  noStoreJson,
  readJsonObject,
  requireAdminActor,
  whatsappServerErrorResponse,
} from "@/lib/whatsapp/meta/route-utils";
import {
  getWhatsAppAdminClient,
  writeWhatsAppAudit,
} from "@/lib/whatsapp/meta/server";
import {
  isMetaConfigStored,
  loadWhatsAppConfigRow,
  metaGraphConfigFromRow,
} from "@/lib/whatsapp/meta/config";
import {
  isTemplateCategory,
  isWhatsAppPurpose,
  listStoredWhatsAppTemplates,
} from "@/lib/whatsapp/meta/templates";
import { createMetaTemplate } from "@/lib/whatsapp/metaWhatsAppService";
import { WhatsAppServerError } from "@/lib/whatsapp/meta/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest): Promise<Response> {
  const actor = await authenticateWhatsAppAdmin(request);
  if (actor instanceof NextResponse) return actor;
  try {
    return noStoreJson(await listStoredWhatsAppTemplates());
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const actor = await authenticateWhatsAppAdmin(request);
  if (actor instanceof NextResponse) return actor;
  const admin = requireAdminActor(request, actor);
  if (admin instanceof NextResponse) return admin;

  const body = await readJsonObject(request);
  if (body instanceof NextResponse) return body;

  try {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const language = typeof body.language === "string" ? body.language.trim() : "";
    const category = body.category;
    const purpose = body.purpose ?? null;
    if (!/^[a-z0-9_]{1,512}$/.test(name)) {
      throw new WhatsAppServerError(400, "INVALID_TEMPLATE_NAME", "El nombre debe usar minúsculas, números y guiones bajos.");
    }
    if (!/^[a-z]{2}(?:_[A-Z]{2})?$/.test(language)) {
      throw new WhatsAppServerError(400, "INVALID_TEMPLATE_LANGUAGE", "El idioma debe tener el formato es o es_CO.");
    }
    if (!isTemplateCategory(category)) {
      throw new WhatsAppServerError(400, "INVALID_TEMPLATE_CATEGORY", "La categoría debe ser UTILITY, MARKETING o AUTHENTICATION.");
    }
    if (purpose !== null && !isWhatsAppPurpose(purpose)) {
      throw new WhatsAppServerError(400, "INVALID_TEMPLATE_PURPOSE", "El caso de uso de la plantilla no es válido.");
    }
    if (!Array.isArray(body.components) || body.components.length === 0) {
      throw new WhatsAppServerError(400, "INVALID_TEMPLATE_COMPONENTS", "La plantilla debe incluir componentes.");
    }
    if (JSON.stringify(body.components).length > 50_000) {
      throw new WhatsAppServerError(400, "TEMPLATE_TOO_LARGE", "Los componentes de la plantilla son demasiado grandes.");
    }
    if (!body.components.some((component) => {
      if (!component || typeof component !== "object") return false;
      const item = component as { type?: unknown; text?: unknown };
      return String(item.type ?? "").toUpperCase() === "BODY" && typeof item.text === "string" && item.text.trim().length > 0;
    })) {
      throw new WhatsAppServerError(400, "INVALID_TEMPLATE_COMPONENTS", "La plantilla debe incluir un componente BODY con texto.");
    }

    const row = await loadWhatsAppConfigRow();
    if (!row || !isMetaConfigStored(row)) {
      throw new WhatsAppServerError(503, "META_NOT_CONFIGURED", "Configura Meta Cloud API antes de crear plantillas.");
    }
    const config = metaGraphConfigFromRow(row);
    const created = await createMetaTemplate(config, {
      name,
      language,
      category,
      components: body.components,
    });
    const client = getWhatsAppAdminClient();
    if (!client) {
      throw new WhatsAppServerError(503, "SUPABASE_SERVICE_ROLE_MISSING", "Falta SUPABASE_SERVICE_ROLE_KEY.");
    }
    const now = new Date().toISOString();
    const id = created.id ?? `${config.wabaId}:${name}:${language}`;
    const templateRow = {
      id,
      waba_id: config.wabaId,
      name,
      language,
      category,
      status: created.status ?? "PENDING",
      purpose: typeof purpose === "string" ? purpose : null,
      components_json: body.components,
      rejected_reason: null,
      updated_at: now,
    };
    const { error } = await client
      .from("whatsapp_templates")
      .upsert(templateRow, { onConflict: "waba_id,name,language" });
    if (error) {
      throw new WhatsAppServerError(503, "WHATSAPP_TEMPLATE_SAVE_FAILED", `Meta creó la plantilla pero no se guardó localmente: ${error.message}`);
    }
    await writeWhatsAppAudit({
      action: "WHATSAPP_TEMPLATE_CREATED",
      entity: "whatsapp_template",
      entityId: id,
      actor,
      details: { name, language, category, purpose: templateRow.purpose },
    });
    const stored = await listStoredWhatsAppTemplates();
    const template = stored.find((item) => item.name === name && item.language === language) ?? null;
    return noStoreJson({ templates: stored, created: template });
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
