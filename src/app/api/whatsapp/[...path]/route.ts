import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateWhatsAppRequest,
  isSameOriginWhatsAppRequest,
  whatsappErrorResponse,
} from "@/lib/whatsapp/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

const ALLOWED_PATHS = [
  /^session\/(status|qr|events|logout|pairing\/stop)$/,
  /^messages\/(send|send-image|send-document)$/,
  /^messages\/status\/[A-Za-z0-9_.+=-]{1,200}$/,
];

const ADMIN_ONLY = new Set(["session/qr", "session/events", "session/logout", "session/pairing/stop"]);

function isAllowedPath(resource: string): boolean {
  return ALLOWED_PATHS.some((pattern) => pattern.test(resource));
}

async function proxy(request: NextRequest, context: RouteContext, method: "GET" | "POST"): Promise<Response> {
  const { path } = await context.params;
  const resource = path.join("/");
  if (!isAllowedPath(resource)) {
    return whatsappErrorResponse(404, "NOT_FOUND", "Ruta de WhatsApp no encontrada.");
  }

  const allowedMethod =
    method === "GET"
      ? resource === "session/status" ||
        resource === "session/qr" ||
        resource === "session/events" ||
        resource.startsWith("messages/status/")
      : resource === "session/logout" ||
        resource === "session/pairing/stop" ||
        resource === "messages/send" ||
        resource === "messages/send-image" ||
        resource === "messages/send-document";
  if (!allowedMethod) {
    return whatsappErrorResponse(405, "METHOD_NOT_ALLOWED", "Método no permitido para esta ruta.");
  }

  if (!isSameOriginWhatsAppRequest(request)) {
    return whatsappErrorResponse(403, "ORIGIN_NOT_ALLOWED", "Origen no permitido.");
  }

  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;
  if (ADMIN_ONLY.has(resource) && actor.role !== "ADMIN") {
    return whatsappErrorResponse(403, "FORBIDDEN", "Solo el dueño puede vincular o cerrar la sesión de WhatsApp.");
  }

  const bridgeUrl = process.env.WA_BRIDGE_URL?.replace(/\/+$/, "");
  const bridgeToken = process.env.WA_BRIDGE_TOKEN;
  if (!bridgeUrl || !bridgeToken) {
    return whatsappErrorResponse(
      503,
      "WA_BRIDGE_NOT_CONFIGURED",
      "El puente de WhatsApp no está configurado en el servidor.",
    );
  }

  let target: URL;
  try {
    target = new URL(`/${resource}`, `${bridgeUrl}/`);
  } catch {
    return whatsappErrorResponse(503, "WA_BRIDGE_NOT_CONFIGURED", "WA_BRIDGE_URL no es una URL válida.");
  }
  target.search = request.nextUrl.search;

  const headers = new Headers({
    Authorization: `Bearer ${bridgeToken}`,
    Accept:
      resource === "session/events"
        ? "text/event-stream"
        : (request.headers.get("accept") ?? "application/json"),
    "x-wa-actor-id": actor.id.slice(0, 120),
    "x-wa-actor-role": actor.role,
  });

  let body: string | undefined;
  if (method === "POST") {
    body = await request.text();
    if (body.length > 12 * 1024 * 1024) {
      return whatsappErrorResponse(413, "BODY_TOO_LARGE", "El contenido supera el máximo permitido.");
    }
    if (body) headers.set("Content-Type", request.headers.get("content-type") ?? "application/json");
  }

  const isEventStream = resource === "session/events";
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      body,
      cache: "no-store",
      signal: isEventStream
        ? request.signal
        : AbortSignal.any([request.signal, AbortSignal.timeout(65_000)]),
    });
  } catch {
    return whatsappErrorResponse(502, "WA_BRIDGE_UNREACHABLE", "No se pudo contactar al puente de WhatsApp.");
  }

  if (isEventStream) {
    if (!upstream.ok) {
      const text = await upstream.text();
      return new NextResponse(text, {
        status: upstream.status,
        headers: {
          "Content-Type": upstream.headers.get("content-type") ?? "application/json",
          "Cache-Control": "no-store",
        },
      });
    }
    if (!upstream.body) {
      return whatsappErrorResponse(502, "WA_BRIDGE_EMPTY_STREAM", "El puente no envió el flujo de eventos.");
    }
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  const text = await upstream.text();
  const responseHeaders = new Headers({
    "Content-Type": upstream.headers.get("content-type") ?? "application/json",
    "Cache-Control": "no-store",
  });
  for (const name of ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  return new NextResponse(text, { status: upstream.status, headers: responseHeaders });
}

export async function GET(request: NextRequest, context: RouteContext): Promise<Response> {
  return proxy(request, context, "GET");
}

export async function POST(request: NextRequest, context: RouteContext): Promise<Response> {
  return proxy(request, context, "POST");
}
