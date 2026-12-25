"use client";

import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type {
  WhatsAppDeliveryResponse,
  WhatsAppSendResponse,
  WhatsAppSessionState,
} from "./types";

export class WhatsAppApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterMs: number | null;

  constructor(status: number, code: string, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = "WhatsAppApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * The bridge token must never reach the browser. All calls go through the
 * authenticated Next.js proxy at /api/whatsapp/*, which verifies the Supabase
 * session and injects the bridge token server-side.
 */
export function isWhatsAppEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WHATSAPP_ENABLED === "true";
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
  return new WhatsAppApiError(
    response.status,
    detail?.code ?? "WHATSAPP_HTTP_ERROR",
    detail?.message ?? `WhatsApp respondió con error ${response.status}.`,
    retryAfterMs,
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
