import { MetaGraphError } from "./meta/errors";

export interface MetaGraphConfig {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret?: string;
  verifyToken?: string;
  businessPhoneE164?: string;
  graphVersion: string;
  graphBaseUrl: string;
}

export interface MetaPhoneNumberInfo {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
}

export interface MetaTemplate {
  id?: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components?: unknown[];
  rejected_reason?: string | null;
}

export interface MetaTemplateInput {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  components: unknown[];
}

export interface MetaTemplateCreated {
  id?: string;
  name?: string;
  language?: string;
  category?: string;
  status?: string;
}

interface GraphErrorShape {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
    error_user_msg?: string;
    error_data?: unknown;
  };
}

function graphPath(config: MetaGraphConfig, path: string): string {
  return `${config.graphBaseUrl.replace(/\/+$/, "")}/${config.graphVersion}/${path.replace(/^\/+/, "")}`;
}

function digits(phone: string): string {
  return phone.replace(/\D/g, "");
}

async function graphError(response: Response): Promise<MetaGraphError> {
  let body: GraphErrorShape | null = null;
  try {
    body = (await response.json()) as GraphErrorShape;
  } catch {
    body = null;
  }
  const error = body?.error;
  const message =
    error?.error_user_msg ||
    error?.message ||
    `Meta respondió con HTTP ${response.status}.`;
  const graphCode = error?.code;
  let statusCode = response.status;
  if (response.status === 401 || graphCode === 190) statusCode = 401;
  if (
    response.status === 429 ||
    graphCode === 4 ||
    graphCode === 80007 ||
    graphCode === 130429
  ) {
    statusCode = 429;
  }
  return new MetaGraphError(
    statusCode,
    graphCode ? `META_${graphCode}` : `META_HTTP_${response.status}`,
    message,
    {
      graphCode,
      graphSubcode: error?.error_subcode,
      graphType: error?.type,
      fbtraceId: error?.fbtrace_id,
      errorUserMessage: error?.error_user_msg,
      details: error?.error_data,
    },
  );
}

async function graphFetch(
  config: MetaGraphConfig,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new MetaGraphError(
      502,
      "META_NETWORK_ERROR",
      "No se pudo contactar a la API de Meta. Revisa la conexión del servidor.",
    );
  }
  if (!response.ok) throw await graphError(response);
  if (response.status === 204) return null;
  return response.json();
}

export async function getMetaPhoneNumberInfo(
  config: MetaGraphConfig,
): Promise<MetaPhoneNumberInfo> {
  const query = new URLSearchParams({
    fields: "id,display_phone_number,verified_name,quality_rating",
  });
  const url = graphPath(config, config.phoneNumberId);
  const data = (await graphFetch(config, `${url}?${query.toString()}`, {
    method: "GET",
  })) as {
    id?: string;
    display_phone_number?: string;
    verified_name?: string;
    quality_rating?: string;
  };
  if (!data || (data.id && data.id !== config.phoneNumberId)) {
    throw new MetaGraphError(
      502,
      "META_PHONE_MISMATCH",
      "La API de Meta no confirmó el phone_number_id configurado.",
    );
  }
  return {
    id: data.id ?? config.phoneNumberId,
    displayPhoneNumber: data.display_phone_number ?? null,
    verifiedName: data.verified_name ?? null,
    qualityRating: data.quality_rating ?? null,
  };
}

export async function uploadMetaMedia(
  config: MetaGraphConfig,
  base64: string,
  mimeType: string,
  fileName?: string,
): Promise<string> {
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length === 0) {
    throw new MetaGraphError(400, "META_EMPTY_MEDIA", "El archivo a enviar está vacío.");
  }
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: mimeType }),
    fileName ?? (mimeType.startsWith("image/") ? "image" : "documento.pdf"),
  );
  const data = (await graphFetch(config, graphPath(config, `${config.phoneNumberId}/media`), {
    method: "POST",
    body: form,
  })) as { id?: string } | null;
  if (!data?.id) {
    throw new MetaGraphError(502, "META_MEDIA_FAILED", "Meta no devolvió el id del archivo subido.");
  }
  return data.id;
}

export async function sendMetaText(
  config: MetaGraphConfig,
  to: string,
  text: string,
): Promise<{ messageId: string }> {
  const data = (await graphFetch(config, graphPath(config, `${config.phoneNumberId}/messages`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: digits(to),
      type: "text",
      text: { body: text },
    }),
  })) as { messages?: Array<{ id?: string }> } | null;
  const messageId = data?.messages?.[0]?.id;
  if (!messageId) {
    throw new MetaGraphError(502, "META_NO_MESSAGE_ID", "Meta no devolvió el id del mensaje.");
  }
  return { messageId };
}

export async function sendMetaImage(
  config: MetaGraphConfig,
  to: string,
  base64: string,
  mimeType: string,
  caption: string,
): Promise<{ messageId: string }> {
  const mediaId = await uploadMetaMedia(config, base64, mimeType);
  const data = (await graphFetch(config, graphPath(config, `${config.phoneNumberId}/messages`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: digits(to),
      type: "image",
      image: { id: mediaId, ...(caption ? { caption } : {}) },
    }),
  })) as { messages?: Array<{ id?: string }> } | null;
  const messageId = data?.messages?.[0]?.id;
  if (!messageId) {
    throw new MetaGraphError(502, "META_NO_MESSAGE_ID", "Meta no devolvió el id del mensaje.");
  }
  return { messageId };
}

export async function sendMetaDocument(
  config: MetaGraphConfig,
  to: string,
  base64: string,
  mimeType: string,
  fileName: string,
  caption: string,
): Promise<{ messageId: string }> {
  const mediaId = await uploadMetaMedia(config, base64, mimeType, fileName);
  const data = (await graphFetch(config, graphPath(config, `${config.phoneNumberId}/messages`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: digits(to),
      type: "document",
      document: {
        id: mediaId,
        filename: fileName,
        ...(caption ? { caption } : {}),
      },
    }),
  })) as { messages?: Array<{ id?: string }> } | null;
  const messageId = data?.messages?.[0]?.id;
  if (!messageId) {
    throw new MetaGraphError(502, "META_NO_MESSAGE_ID", "Meta no devolvió el id del mensaje.");
  }
  return { messageId };
}

export async function sendMetaTemplate(
  config: MetaGraphConfig,
  to: string,
  templateName: string,
  language: string,
  components: unknown[],
): Promise<{ messageId: string }> {
  const payload: Record<string, unknown> = {
    messaging_product: "whatsapp",
    to: digits(to),
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      ...(components.length > 0 ? { components } : {}),
    },
  };
  const data = (await graphFetch(config, graphPath(config, `${config.phoneNumberId}/messages`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })) as { messages?: Array<{ id?: string }> } | null;
  const messageId = data?.messages?.[0]?.id;
  if (!messageId) {
    throw new MetaGraphError(502, "META_NO_MESSAGE_ID", "Meta no devolvió el id del mensaje.");
  }
  return { messageId };
}

export async function listMetaTemplates(
  config: MetaGraphConfig,
  maxPages = 10,
): Promise<MetaTemplate[]> {
  const query = new URLSearchParams({
    fields: "id,name,status,language,category,components,rejected_reason",
    limit: "100",
  });
  const templates: MetaTemplate[] = [];
  let nextUrl: string | null = graphPath(
    config,
    `${config.wabaId}/message_templates?${query.toString()}`,
  );
  for (let page = 0; nextUrl && page < maxPages; page += 1) {
    const data = (await graphFetch(config, nextUrl, { method: "GET" })) as {
      data?: MetaTemplate[];
      paging?: { next?: string };
    } | null;
    if (Array.isArray(data?.data)) templates.push(...data.data);
    nextUrl = data?.paging?.next ?? null;
  }
  return templates;
}

export async function createMetaTemplate(
  config: MetaGraphConfig,
  input: MetaTemplateInput,
): Promise<MetaTemplateCreated> {
  const data = await graphFetch(
    config,
    graphPath(config, `${config.wabaId}/message_templates`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: input.name,
        language: input.language,
        category: input.category,
        components: input.components,
      }),
    },
  );
  return (data ?? {}) as MetaTemplateCreated;
}

/**
 * Edit a template (for example a rejected one) and send it back to review.
 * Meta uses POST /{message_template_id} with category and components.
 */
export async function updateMetaTemplate(
  config: MetaGraphConfig,
  templateId: string,
  input: { category: "UTILITY" | "MARKETING" | "AUTHENTICATION"; components: unknown[] },
): Promise<{ success?: boolean; id?: string; name?: string; category?: string }> {
  const data = await graphFetch(config, graphPath(config, templateId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: input.category, components: input.components }),
  });
  return (data ?? {}) as { success?: boolean; id?: string; name?: string; category?: string };
}
