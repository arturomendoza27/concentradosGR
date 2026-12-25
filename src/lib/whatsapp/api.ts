"use client";

import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type {
  WhatsAppConfigPublic,
  WhatsAppDeliveryResponse,
  WhatsAppDispatchInput,
  WhatsAppDispatchResult,
  WhatsAppMessageKind,
  WhatsAppProvider,
  WhatsAppPurpose,
  WhatsAppRemoteLogStatus,
  WhatsAppRouteInfo,
  WhatsAppSendResponse,
  WhatsAppSessionState,
  WhatsAppTemplate,
} from "./types";

export class WhatsAppApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterMs: number | null;
  readonly provider: WhatsAppProvider | null;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterMs: number | null = null,
    provider: WhatsAppProvider | null = null,
  ) {
    super(message);
    this.name = "WhatsAppApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
    this.provider = provider;
  }
}

export function isBaileysEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WHATSAPP_ENABLED === "true";
}

export function isMetaEnabled(): boolean {
  return process.env.NEXT_PUBLIC_META_WHATSAPP_ENABLED === "true";
}

/**
 * The module is enabled when at least one provider is compiled in. Baileys
 * calls still go through the authenticated Next.js proxy; Meta calls go to
 * server-side routes that never expose the Graph API token to the browser.
 */
export function isWhatsAppEnabled(): boolean {
  return isBaileysEnabled() || isMetaEnabled();
}

async function authHeaders(): Promise<Headers> {
  const headers = new Headers();
  if (!isSupabaseConfigured()) return headers;
  try {
    const supabase = getSupabaseBrowserClient();
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) {
      headers.set("Authorization", `Bearer ${data.session.access_token}`);
    }
  } catch {
    // The proxy will return a clear 401/503 when the session/bridge is missing.
  }
  return headers;
}

function parseServerError(value: unknown): { code: string; message: string } | null {
  if (!value || typeof value !== "object") return null;
  const payload = value as { error?: unknown; message?: unknown };
  if (typeof payload.error === "string") {
    return { code: "WHATSAPP_ERROR", message: payload.error };
  }
  if (payload.error && typeof payload.error === "object") {
    const error = payload.error as { code?: unknown; message?: unknown };
    if (typeof error.message === "string") {
      return {
        code: typeof error.code === "string" ? error.code : "WHATSAPP_ERROR",
        message: error.message,
      };
    }
  }
  if (typeof payload.message === "string") {
    return { code: "WHATSAPP_ERROR", message: payload.message };
  }
  return null;
}

async function toApiError(response: Response): Promise<WhatsAppApiError> {
  let detail: { code: string; message: string } | null = null;
  try {
    detail = parseServerError(await response.json());
  } catch {
    detail = null;
  }
  const retryAfter = Number(response.headers.get("retry-after") ?? "");
  const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1_000 : null;
  const providerHeader = response.headers.get("x-wa-provider");
  const provider =
    providerHeader === "baileys" || providerHeader === "meta" ? providerHeader : null;
  return new WhatsAppApiError(
    response.status,
    detail?.code ?? "WHATSAPP_HTTP_ERROR",
    detail?.message ?? `WhatsApp respondió con error ${response.status}.`,
    retryAfterMs,
    provider,
  );
}

async function rawRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = await authHeaders();
  const supplied = new Headers(init.headers);
  supplied.forEach((value, key) => headers.set(key, value));
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (!headers.has("Accept")) headers.set("Accept", "application/json");

  const response = await fetch(`/api/whatsapp/${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!response.ok) throw await toApiError(response);
  return response;
}

async function jsonRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await rawRequest(path, init);
  return (await response.json()) as T;
}

export function getSessionStatus(): Promise<WhatsAppSessionState> {
  return jsonRequest<WhatsAppSessionState>("session/status");
}

export function requestWhatsAppQr(): Promise<WhatsAppSessionState> {
  return jsonRequest<WhatsAppSessionState>("session/qr");
}

export function logoutWhatsApp(): Promise<WhatsAppSessionState> {
  return jsonRequest<WhatsAppSessionState>("session/logout", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function stopWhatsAppPairing(): Promise<WhatsAppSessionState> {
  return jsonRequest<WhatsAppSessionState>("session/pairing/stop", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function sendWhatsAppText(input: {
  to: string;
  text: string;
  messageId?: string;
}): Promise<WhatsAppSendResponse> {
  return jsonRequest<WhatsAppSendResponse>("messages/send", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function sendWhatsAppImage(input: {
  to: string;
  base64: string;
  caption: string;
  mimetype: string;
  messageId?: string;
}): Promise<WhatsAppSendResponse> {
  return jsonRequest<WhatsAppSendResponse>("messages/send-image", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function sendWhatsAppDocument(input: {
  to: string;
  base64: string;
  filename: string;
  caption: string;
  messageId?: string;
}): Promise<WhatsAppSendResponse> {
  return jsonRequest<WhatsAppSendResponse>("messages/send-document", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getWhatsAppMessageStatus(messageId: string): Promise<WhatsAppDeliveryResponse> {
  return jsonRequest<WhatsAppDeliveryResponse>(`messages/status/${encodeURIComponent(messageId)}`);
}

export function dispatchWhatsAppMessage(input: WhatsAppDispatchInput): Promise<WhatsAppDispatchResult> {
  return jsonRequest<WhatsAppDispatchResult>("dispatch", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getWhatsAppRouteInfo(input: {
  to: string;
  purpose: WhatsAppPurpose;
  kind: WhatsAppMessageKind;
}): Promise<WhatsAppRouteInfo> {
  const query = new URLSearchParams({
    to: input.to,
    purpose: input.purpose,
    kind: input.kind,
  });
  return jsonRequest<WhatsAppRouteInfo>(`route-info?${query.toString()}`);
}

export function getWhatsAppConfig(): Promise<WhatsAppConfigPublic> {
  return jsonRequest<WhatsAppConfigPublic>("config");
}

export interface SaveWhatsAppConfigInput {
  mode?: WhatsAppProvider;
  meta?: {
    phoneNumberId: string;
    wabaId: string;
    accessToken: string;
    appSecret: string;
    verifyToken: string;
    businessPhoneE164: string;
  };
}

export function saveWhatsAppConfig(input: SaveWhatsAppConfigInput): Promise<WhatsAppConfigPublic> {
  return jsonRequest<WhatsAppConfigPublic>("config", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function testMetaWhatsAppConnection(): Promise<WhatsAppConfigPublic> {
  return jsonRequest<WhatsAppConfigPublic>("config/test", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function getMetaWhatsAppTemplates(): Promise<WhatsAppTemplate[]> {
  return jsonRequest<WhatsAppTemplate[]>("meta/templates");
}

export function syncMetaWhatsAppTemplates(): Promise<{ templates: WhatsAppTemplate[] }> {
  return jsonRequest<{ templates: WhatsAppTemplate[] }>("meta/templates/sync", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export interface CreateMetaTemplateInput {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  purpose: WhatsAppPurpose | null;
  components: unknown[];
}

export function createMetaWhatsAppTemplate(
  input: CreateMetaTemplateInput,
): Promise<{ templates: WhatsAppTemplate[]; created: WhatsAppTemplate | null }> {
  return jsonRequest("meta/templates", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function assignMetaTemplatePurpose(
  templateId: string,
  purpose: WhatsAppPurpose | null,
): Promise<{ template: WhatsAppTemplate }> {
  return jsonRequest("meta/templates/" + encodeURIComponent(templateId), {
    method: "PATCH",
    body: JSON.stringify({ purpose }),
  });
}

export function updateMetaWhatsAppTemplate(
  templateId: string,
  input: {
    category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
    components: unknown[];
  },
): Promise<{ template: WhatsAppTemplate }> {
  return jsonRequest("meta/templates/" + encodeURIComponent(templateId), {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function getWhatsAppRemoteLogStatus(logId: string): Promise<WhatsAppRemoteLogStatus> {
  return jsonRequest<WhatsAppRemoteLogStatus>(`logs/${encodeURIComponent(logId)}/status`);
}

/**
 * Raw SSE request for fetch-based streaming. EventSource cannot set an
 * Authorization header, so the hook reads the stream with fetch and a
 * ReadableStream parser.
 */
export async function openWhatsAppEventStream(signal: AbortSignal): Promise<Response> {
  const headers = await authHeaders();
  headers.set("Accept", "text/event-stream");
  const response = await fetch("/api/whatsapp/session/events", {
    method: "GET",
    headers,
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await toApiError(response);
  return response;
}
