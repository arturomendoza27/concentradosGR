import {
  baileysBuildEnabled,
  decryptMetaConfig,
  isEncryptionKeyConfigured,
  isMetaConfigStored,
  loadWhatsAppConfigRow,
  markMetaConfigError,
  metaBuildEnabled,
  type WhatsAppConfigRow,
} from "./meta/config";
import {
  getWhatsAppAdminClient,
  requireWhatsAppAdminClient,
  writeWhatsAppAudit,
  type ServerActor,
} from "./meta/server";
import {
  MetaGraphError,
  WhatsAppServerError,
  isMetaGraphAuthError,
} from "./meta/errors";
import {
  sendMetaDocument,
  sendMetaImage,
  sendMetaTemplate,
  sendMetaText,
  uploadMetaMedia,
  type MetaGraphConfig,
} from "./metaWhatsAppService";
import { normalizePhoneE164 } from "./phone";
import type {
  WhatsAppDispatchInput,
  WhatsAppDispatchResult,
  WhatsAppProvider,
  WhatsAppPurpose,
  WhatsAppRouteInfo,
  WhatsAppDeliveryStatus,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TemplateComponent {
  type?: string;
  format?: string;
  text?: string;
  [key: string]: unknown;
}

export interface TemplateRecord {
  id: string;
  waba_id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  purpose: string | null;
  components_json: unknown;
  rejected_reason?: string | null;
}

interface ModeContext {
  mode: WhatsAppProvider;
  row: WhatsAppConfigRow | null;
}

interface WindowInfo {
  windowOpen: boolean;
  lastInboundAt: string | null;
}

function toMetaConfig(row: WhatsAppConfigRow): MetaGraphConfig {
  const decrypted = decryptMetaConfig(row);
  return {
    phoneNumberId: decrypted.phoneNumberId,
    wabaId: decrypted.wabaId,
    accessToken: decrypted.accessToken,
    appSecret: decrypted.appSecret,
    verifyToken: decrypted.verifyToken,
    businessPhoneE164: decrypted.businessPhoneE164,
    graphVersion: decrypted.graphVersion,
    graphBaseUrl: decrypted.graphBaseUrl,
  };
}

async function getModeContext(): Promise<ModeContext> {
  const metaEnabled = metaBuildEnabled();
  const baileysEnabled = baileysBuildEnabled();

  if (!metaEnabled) {
    if (!baileysEnabled) {
      throw new WhatsAppServerError(503, "WHATSAPP_DISABLED", "La integración de WhatsApp está deshabilitada en este build.");
    }
    // Preserve the existing Baileys-only deployment even before 0003 is applied.
    return { mode: "baileys", row: null };
  }

  if (!getWhatsAppAdminClient()) {
    throw new WhatsAppServerError(
      503,
      "SUPABASE_SERVICE_ROLE_MISSING",
      "La integración con Meta requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.",
    );
  }

  const row = await loadWhatsAppConfigRow();
  const mode = row?.mode ?? (baileysEnabled ? "baileys" : "meta");
  if (mode === "baileys" && !baileysEnabled) {
    throw new WhatsAppServerError(503, "BAILEYS_DISABLED", "Baileys no está habilitado en este build.");
  }
  return { mode, row };
}

function parseComponents(value: unknown): TemplateComponent[] {
  if (Array.isArray(value)) return value.filter((item): item is TemplateComponent => Boolean(item && typeof item === "object"));
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is TemplateComponent => Boolean(item && typeof item === "object"));
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function bodyVariableCount(text: string): number {
  let count = 0;
  for (const match of text.matchAll(/{{\s*(\d+)\s*}}/g)) {
    const index = Number(match[1]);
    if (Number.isFinite(index) && index > count) count = index;
  }
  return count;
}

async function findApprovedTemplate(
  row: WhatsAppConfigRow,
  purpose: WhatsAppPurpose,
): Promise<TemplateRecord | null> {
  const client = requireWhatsAppAdminClient();
  const { data, error } = await client
    .from("whatsapp_templates")
    .select("id,waba_id,name,language,category,status,purpose,components_json,rejected_reason")
    .eq("waba_id", row.meta_waba_id as string)
    .eq("purpose", purpose)
    .eq("status", "APPROVED")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new WhatsAppServerError(
      503,
      "WHATSAPP_TEMPLATES_UNAVAILABLE",
      `No se pudieron consultar las plantillas de Meta: ${error.message}`,
    );
  }
  return (data as TemplateRecord | null) ?? null;
}

export async function getWhatsAppWindowInfo(phoneE164: string): Promise<WindowInfo> {
  const client = getWhatsAppAdminClient();
  if (!client) return { windowOpen: false, lastInboundAt: null };
  const [contactsResult, inboundResult] = await Promise.all([
    client.from("contacts").select("last_inbound_at").eq("phone_e164", phoneE164),
    client
      .from("whatsapp_inbound_messages")
      .select("received_at")
      .eq("from_e164", phoneE164)
      .order("received_at", { ascending: false })
      .limit(1),
  ]);
  const dates: string[] = [];
  for (const contact of contactsResult.data ?? []) {
    if (typeof contact.last_inbound_at === "string") dates.push(contact.last_inbound_at);
  }
  const inbound = inboundResult.data?.[0];
  if (typeof inbound?.received_at === "string") dates.push(inbound.received_at);
  if (dates.length === 0) return { windowOpen: false, lastInboundAt: null };
  const latest = dates.sort((a, b) => b.localeCompare(a))[0] ?? null;
  const latestMs = latest ? new Date(latest).getTime() : 0;
  return {
    windowOpen: Number.isFinite(latestMs) && Date.now() - latestMs < DAY_MS && latestMs <= Date.now(),
    lastInboundAt: latest,
  };
}

export function headerCompatibility(
  components: TemplateComponent[],
  kind: WhatsAppDispatchInput["messageKind"],
): { ok: true; header: TemplateComponent | null; headerFormat: string | null } | { ok: false; reason: string } {
  const header = components.find((component) => String(component.type ?? "").toUpperCase() === "HEADER") ?? null;
  const format = header ? String(header.format ?? "TEXT").toUpperCase() : null;
  if (kind === "image") {
    if (format !== "IMAGE") {
      return { ok: false, reason: "La plantilla seleccionada no tiene cabecera de imagen aprobada para este envío." };
    }
  } else if (kind === "document") {
    if (format !== "DOCUMENT") {
      return { ok: false, reason: "La plantilla seleccionada no tiene cabecera de documento aprobada para este envío." };
    }
  } else if (format === "IMAGE" || format === "DOCUMENT") {
    return { ok: false, reason: "La plantilla seleccionada requiere una imagen o un documento; este mensaje es solo texto." };
  } else if (format === "TEXT" && bodyVariableCount(String(header?.text ?? "")) > 0) {
    return { ok: false, reason: "La plantilla usa variables en la cabecera de texto; esta versión del envío solo admite variables en el cuerpo." };
  }
  return { ok: true, header, headerFormat: format };
}

export interface TemplatePlan {
  template: TemplateRecord;
  components: TemplateComponent[];
  body: TemplateComponent | null;
  header: TemplateComponent | null;
  headerFormat: string | null;
}

export function planTemplate(
  template: TemplateRecord,
  input: WhatsAppDispatchInput,
): TemplatePlan {
  const components = parseComponents(template.components_json);
  const compatibility = headerCompatibility(components, input.messageKind);
  if (!compatibility.ok) {
    throw new WhatsAppServerError(422, "META_TEMPLATE_HEADER_MISMATCH", compatibility.reason, "meta");
  }
  const body = components.find((component) => String(component.type ?? "").toUpperCase() === "BODY") ?? null;
  const required = bodyVariableCount(String(body?.text ?? ""));
  const params = input.templateParams ?? [];
  if (params.length < required) {
    throw new WhatsAppServerError(
      422,
      "META_TEMPLATE_PARAMS_MISSING",
      `La plantilla ${template.name} requiere ${required} variable(s) de cuerpo y se recibieron ${params.length}.`,
      "meta",
    );
  }
  return {
    template,
    components,
    body,
    header: compatibility.header,
    headerFormat: compatibility.headerFormat,
  };
}

export function buildTemplateComponents(
  plan: TemplatePlan,
  input: WhatsAppDispatchInput,
  headerMediaId: string | null,
): unknown[] {
  const components: unknown[] = [];
  if (plan.headerFormat === "IMAGE" && headerMediaId) {
    components.push({ type: "header", parameters: [{ type: "image", image: { id: headerMediaId } }] });
  } else if (plan.headerFormat === "DOCUMENT" && headerMediaId) {
    components.push({
      type: "header",
      parameters: [
        {
          type: "document",
          document: { id: headerMediaId, filename: input.fileName ?? "documento.pdf" },
        },
      ],
    });
  }
  const required = bodyVariableCount(String(plan.body?.text ?? ""));
  if (required > 0) {
    const params = (input.templateParams ?? []).slice(0, required);
    components.push({
      type: "body",
      parameters: params.map((text) => ({ type: "text", text: String(text ?? "") })),
    });
  }
  return components;
}

async function logMetaResult(
  input: WhatsAppDispatchInput,
  actor: ServerActor,
  result: {
    status: "sent" | "failed";
    messageId?: string | null;
    templateName?: string | null;
    templateCategory?: string | null;
    deliveryStatus: WhatsAppDeliveryStatus;
    errorMessage?: string | null;
  },
): Promise<void> {
  const client = getWhatsAppAdminClient();
  if (!client) return;
  const now = new Date().toISOString();
  try {
    await client.from("whatsapp_logs").upsert(
      {
        id: input.logId,
        job_id: input.jobId,
        user_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actor.id)
          ? actor.id
          : null,
        user_name: actor.name,
        recipient_type: input.recipientType,
        recipient_phone: input.to,
        recipient_name: input.recipientName ?? null,
        message_kind: input.messageKind,
        related_entity_type: input.relatedEntityType ?? null,
        related_entity_id: input.relatedEntityId ?? null,
        purpose: input.purpose,
        provider: "meta",
        status: result.status,
        delivery_status: result.deliveryStatus,
        attempts: 1,
        wa_message_id: result.messageId ?? null,
        meta_message_id: result.messageId ?? null,
        template_name: result.templateName ?? null,
        template_category: result.templateCategory ?? null,
        error_message: result.errorMessage ?? null,
        created_at: input.logCreatedAt ?? now,
        updated_at: now,
        sent_at: result.status === "sent" ? now : null,
      },
      { onConflict: "id" },
    );
  } catch {
    // The local log still exists; never make a successful WhatsApp send fail because of logging.
  }
}

async function dispatchBaileys(
  input: WhatsAppDispatchInput,
  actor: ServerActor,
): Promise<WhatsAppDispatchResult> {
  const bridgeUrl = process.env.WA_BRIDGE_URL?.replace(/\/+$/, "");
  const bridgeToken = process.env.WA_BRIDGE_TOKEN;
  if (!bridgeUrl || !bridgeToken) {
    throw new WhatsAppServerError(
      503,
      "WA_BRIDGE_NOT_CONFIGURED",
      "El puente de WhatsApp (Baileys) no está configurado en el servidor.",
      "baileys",
    );
  }
  const to = normalizePhoneE164(input.to);
  let path = "messages/send";
  let body: Record<string, unknown>;
  const messageId = input.messageId ?? input.jobId;
  if (input.messageKind === "image") path = "messages/send-image";
  if (input.messageKind === "document") path = "messages/send-document";
  if (input.messageKind === "text") {
    body = { to, text: input.text ?? "", messageId };
  } else if (input.messageKind === "image") {
    body = {
      to,
      base64: input.imageBase64,
      caption: input.caption ?? "",
      mimetype: input.imageMimeType ?? "image/png",
      messageId,
    };
  } else {
    body = {
      to,
      base64: input.documentBase64,
      filename: input.fileName ?? "documento.pdf",
      caption: input.caption ?? "",
      messageId,
    };
  }

  let response: Response;
  try {
    response = await fetch(`${bridgeUrl}/${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bridgeToken}`,
        "Content-Type": "application/json",
        "x-wa-actor-id": actor.id,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new WhatsAppServerError(502, "WA_BRIDGE_UNREACHABLE", "No se pudo contactar al puente de WhatsApp.", "baileys");
  }
  const payload = (await response.json().catch(() => null)) as
    | { messageId?: string; error?: { code?: string; message?: string } }
    | null;
  if (!response.ok) {
    throw new WhatsAppServerError(
      response.status >= 400 && response.status < 500 ? response.status : 502,
      payload?.error?.code ?? "WA_BRIDGE_ERROR",
      payload?.error?.message ?? `El puente de WhatsApp respondió ${response.status}.`,
      "baileys",
    );
  }
  const sentId = payload?.messageId;
  if (!sentId) {
    throw new WhatsAppServerError(502, "WA_BRIDGE_NO_MESSAGE_ID", "El puente no devolvió el id del mensaje.", "baileys");
  }
  return {
    ok: true,
    provider: "baileys",
    messageId: sentId,
    channel: "freeform",
    deliveryStatus: "sent",
  };
}

async function dispatchMeta(
  input: WhatsAppDispatchInput,
  actor: ServerActor,
  row: WhatsAppConfigRow,
): Promise<WhatsAppDispatchResult> {
  if (!row.meta_waba_id || !row.meta_phone_number_id) {
    throw new WhatsAppServerError(503, "META_NOT_CONFIGURED", "Meta Cloud API no está configurado.", "meta");
  }
  const config = toMetaConfig(row);
  const windowInfo = await getWhatsAppWindowInfo(input.to);
  let template: TemplateRecord | null = null;
  const channel = windowInfo.windowOpen ? "freeform" : "template";
  try {
    if (!windowInfo.windowOpen) {
      template = await findApprovedTemplate(row, input.purpose);
      if (!template) {
        throw new WhatsAppServerError(
          422,
          "META_TEMPLATE_REQUIRED",
          "No hay una plantilla aprobada para este caso de uso y el contacto no tiene la ventana de 24 h abierta.",
          "meta",
        );
      }
    }

    let result: { messageId: string };
    let channelResult: "freeform" | "template" = channel;
    if (windowInfo.windowOpen) {
      if (input.messageKind === "text") {
        if (!input.text?.trim()) {
          throw new WhatsAppServerError(422, "INVALID_MESSAGE", "El texto del mensaje está vacío.", "meta");
        }
        result = await sendMetaText(config, input.to, input.text);
      } else if (input.messageKind === "image") {
        if (!input.imageBase64) {
          throw new WhatsAppServerError(422, "INVALID_MESSAGE", "La imagen del mensaje está vacía.", "meta");
        }
        result = await sendMetaImage(
          config,
          input.to,
          input.imageBase64,
          input.imageMimeType ?? "image/png",
          input.caption ?? "",
        );
      } else {
        if (!input.documentBase64) {
          throw new WhatsAppServerError(422, "INVALID_MESSAGE", "El documento del mensaje está vacío.", "meta");
        }
        result = await sendMetaDocument(
          config,
          input.to,
          input.documentBase64,
          input.documentMimeType ?? "application/pdf",
          input.fileName ?? "documento.pdf",
          input.caption ?? "",
        );
      }
    } else {
      if (!template) throw new Error("unreachable"); // guaranteed above
      const plan = planTemplate(template, input);
      let mediaId: string | null = null;
      if (input.messageKind === "image") {
        if (!input.imageBase64) {
          throw new WhatsAppServerError(422, "INVALID_MESSAGE", "La imagen del mensaje está vacía.", "meta");
        }
        mediaId = await uploadMetaMedia(
          config,
          input.imageBase64,
          input.imageMimeType ?? "image/png",
          "ticket.png",
        );
      } else if (input.messageKind === "document") {
        if (!input.documentBase64) {
          throw new WhatsAppServerError(422, "INVALID_MESSAGE", "El documento del mensaje está vacío.", "meta");
        }
        mediaId = await uploadMetaMedia(
          config,
          input.documentBase64,
          input.documentMimeType ?? "application/pdf",
          input.fileName ?? "documento.pdf",
        );
      }
      const components = buildTemplateComponents(plan, input, mediaId);
      result = await sendMetaTemplate(
        config,
        input.to,
        template.name,
        template.language,
        components,
      );
      channelResult = "template";
    }

    await logMetaResult(input, actor, {
      status: "sent",
      messageId: result.messageId,
      templateName: template?.name ?? null,
      templateCategory: template?.category ?? null,
      deliveryStatus: "sent",
    });
    return {
      ok: true,
      provider: "meta",
      messageId: result.messageId,
      channel: channelResult,
      templateName: template?.name ?? null,
      templateCategory: template?.category ?? null,
      deliveryStatus: "sent",
      logId: input.logId,
    };
  } catch (error) {
    const serverError =
      error instanceof WhatsAppServerError
        ? error
        : new WhatsAppServerError(
            502,
            error instanceof MetaGraphError ? error.code : "META_SEND_FAILED",
            error instanceof Error ? error.message : "Meta no pudo enviar el mensaje.",
          );
    serverError.provider = "meta";
    await logMetaResult(input, actor, {
      status: "failed",
      templateName: template?.name ?? null,
      templateCategory: template?.category ?? null,
      deliveryStatus: "failed",
      errorMessage: serverError.message,
    });
    if (isMetaGraphAuthError(error)) {
      await markMetaConfigError(serverError.message).catch(() => undefined);
    }
    throw serverError;
  }
}

export async function dispatchWhatsAppMessage(
  input: WhatsAppDispatchInput,
  actor: ServerActor,
): Promise<WhatsAppDispatchResult> {
  let attemptedMode: WhatsAppProvider | undefined;
  try {
    const context = await getModeContext();
    attemptedMode = context.mode;
    let result: WhatsAppDispatchResult;
    if (context.mode === "meta") {
      if (!context.row) {
        throw new WhatsAppServerError(503, "META_NOT_CONFIGURED", "Meta Cloud API no está configurado.", "meta");
      }
      result = await dispatchMeta(input, actor, context.row);
    } else {
      result = await dispatchBaileys(input, actor);
    }
    await writeWhatsAppAudit({
      action: "WHATSAPP_MESSAGE_SENT",
      entity: "whatsapp_message",
      entityId: input.logId,
      actor,
      details: {
        provider: result.provider,
        messageId: result.messageId,
        channel: result.channel,
        messageKind: input.messageKind,
        purpose: input.purpose,
        recipientType: input.recipientType,
        templateName: result.templateName ?? null,
      },
    });
    return result;
  } catch (error) {
    const serverError = error instanceof WhatsAppServerError ? error : null;
    if (serverError && !serverError.provider && attemptedMode) {
      serverError.provider = attemptedMode;
    }
    await writeWhatsAppAudit({
      action: "WHATSAPP_MESSAGE_FAILED",
      entity: "whatsapp_message",
      entityId: input.logId,
      actor,
      details: {
        provider: serverError?.provider ?? null,
        code: serverError?.code ?? "WHATSAPP_ERROR",
        messageKind: input.messageKind,
        purpose: input.purpose,
        recipientType: input.recipientType,
      },
    });
    throw error;
  }
}

export async function getWhatsAppRouteInfo(
  to: string,
  purpose: WhatsAppPurpose,
  kind: WhatsAppDispatchInput["messageKind"],
): Promise<WhatsAppRouteInfo> {
  const context = await getModeContext();
  if (context.mode === "baileys") {
    return {
      mode: "baileys",
      provider: "baileys",
      channel: "freeform",
      allowed: true,
      windowOpen: false,
      reason: null,
      costHint: "Conexión no oficial por Baileys; no depende de plantillas de Meta.",
    };
  }
  if (!context.row || !isMetaConfigStored(context.row)) {
    return {
      mode: "meta",
      provider: "meta",
      channel: "template",
      allowed: false,
      windowOpen: false,
      reason: "Meta Cloud API no está configurado. Completa y prueba las credenciales.",
      graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
    };
  }
  if (!isEncryptionKeyConfigured()) {
    return {
      mode: "meta",
      provider: "meta",
      channel: "template",
      allowed: false,
      windowOpen: false,
      reason: "Falta ENCRYPTION_KEY en el servidor para leer las credenciales de Meta.",
      graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
    };
  }
  const windowInfo = await getWhatsAppWindowInfo(to);
  if (windowInfo.windowOpen) {
    return {
      mode: "meta",
      provider: "meta",
      channel: "freeform",
      allowed: true,
      windowOpen: true,
      reason: null,
      costHint: "Ventana de 24 h abierta: se enviará un mensaje de servicio sin plantilla; consulta las tarifas vigentes de Meta.",
      graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
    };
  }
  const template = await findApprovedTemplate(context.row, purpose);
  if (!template) {
    return {
      mode: "meta",
      provider: "meta",
      channel: "template",
      allowed: false,
      windowOpen: false,
      reason: "No hay una plantilla aprobada para este caso de uso. Ventana de 24 h cerrada.",
      graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
    };
  }
  const compatibility = headerCompatibility(parseComponents(template.components_json), kind);
  if (!compatibility.ok) {
    return {
      mode: "meta",
      provider: "meta",
      channel: "template",
      allowed: false,
      windowOpen: false,
      templateName: template.name,
      templateCategory: template.category,
      reason: compatibility.reason,
      graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
    };
  }
  return {
    mode: "meta",
    provider: "meta",
    channel: "template",
    allowed: true,
    windowOpen: false,
    templateName: template.name,
    templateCategory: template.category,
    reason: null,
    costHint: `Plantilla ${template.category} (${template.name}): Meta cobra según la tarifa vigente por país y categoría.`,
    graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
  };
}
