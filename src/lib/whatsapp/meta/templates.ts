import type { WhatsAppPurpose, WhatsAppTemplate } from "../types";
import { requireWhatsAppAdminClient } from "./server";
import { WhatsAppServerError } from "./errors";
import type { MetaTemplate } from "../metaWhatsAppService";

export interface TemplateDbRow {
  id: string;
  waba_id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  purpose: string | null;
  components_json: unknown;
  rejected_reason: string | null;
  created_at: string;
  updated_at: string;
}

const PURPOSES: WhatsAppPurpose[] = [
  "ticket_venta",
  "pedido_proveedor",
  "cmr_recepcion",
  "recordatorio_pago",
  "otro",
];

const CATEGORIES = ["UTILITY", "MARKETING", "AUTHENTICATION"] as const;

export function isWhatsAppPurpose(value: unknown): value is WhatsAppPurpose {
  return typeof value === "string" && (PURPOSES as string[]).includes(value);
}

export function isTemplateCategory(value: unknown): value is (typeof CATEGORIES)[number] {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

function mapCategory(value: string | undefined): "UTILITY" | "MARKETING" | "AUTHENTICATION" {
  const normalized = (value ?? "").toUpperCase();
  return isTemplateCategory(normalized) ? normalized : "UTILITY";
}

function mapPurpose(value: string | null | undefined): WhatsAppPurpose | null {
  return isWhatsAppPurpose(value) ? value : null;
}

export function mapTemplateRow(row: TemplateDbRow): WhatsAppTemplate {
  return {
    id: row.id,
    wabaId: row.waba_id,
    name: row.name,
    language: row.language,
    category: mapCategory(row.category),
    status: row.status,
    purpose: mapPurpose(row.purpose),
    components: Array.isArray(row.components_json) ? row.components_json : [],
    rejectedReason: row.rejected_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listStoredWhatsAppTemplates(): Promise<WhatsAppTemplate[]> {
  const client = requireWhatsAppAdminClient();
  const { data, error } = await client
    .from("whatsapp_templates")
    .select("id,waba_id,name,language,category,status,purpose,components_json,rejected_reason,created_at,updated_at")
    .order("updated_at", { ascending: false });
  if (error) {
    throw new WhatsAppServerError(
      503,
      "WHATSAPP_TEMPLATES_UNAVAILABLE",
      `No se pudieron leer las plantillas: ${error.message}`,
    );
  }
  return ((data ?? []) as TemplateDbRow[]).map(mapTemplateRow);
}

export async function syncWhatsAppTemplates(
  wabaId: string,
  templates: MetaTemplate[],
): Promise<WhatsAppTemplate[]> {
  const client = requireWhatsAppAdminClient();
  const existingResult = await client
    .from("whatsapp_templates")
    .select("id,waba_id,name,language,purpose,created_at")
    .eq("waba_id", wabaId);
  if (existingResult.error) {
    throw new WhatsAppServerError(
      503,
      "WHATSAPP_TEMPLATES_UNAVAILABLE",
      `No se pudieron leer las plantillas locales: ${existingResult.error.message}`,
    );
  }
  const purposeByKey = new Map<string, string | null>();
  for (const row of existingResult.data ?? []) {
    purposeByKey.set(`${row.name}|${row.language}`, row.purpose ?? null);
  }
  const now = new Date().toISOString();
  const rows = templates
    .filter((template) => template && template.name && template.language)
    .map((template) => ({
      id: template.id ?? `${wabaId}:${template.name}:${template.language}`,
      waba_id: wabaId,
      name: template.name,
      language: template.language,
      category: mapCategory(template.category),
      status: template.status || "PENDING",
      purpose: purposeByKey.get(`${template.name}|${template.language}`) ?? null,
      components_json: Array.isArray(template.components) ? template.components : [],
      rejected_reason: template.rejected_reason ?? null,
      updated_at: now,
    }));
  if (rows.length > 0) {
    const { error } = await client
      .from("whatsapp_templates")
      .upsert(rows, { onConflict: "waba_id,name,language" });
    if (error) {
      throw new WhatsAppServerError(
        503,
        "WHATSAPP_TEMPLATES_SYNC_FAILED",
        `No se pudieron sincronizar las plantillas: ${error.message}`,
      );
    }
  }
  return listStoredWhatsAppTemplates();
}
