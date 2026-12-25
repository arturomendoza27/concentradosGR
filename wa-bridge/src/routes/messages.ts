import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { WhatsAppManager } from "../baileys.js";
import { config } from "../config.js";
import { BridgeError, errorMessage } from "../utils/errors.js";
import { decodeBase64Media, fetchRemoteMedia } from "../utils/media.js";
import { normalizePhoneE164 } from "../utils/phone.js";
import type { SlidingWindowRateLimiter } from "../utils/rate-limit.js";

const clientMessageIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{8,80}$/, "messageId debe tener entre 8 y 80 caracteres válidos.")
  .optional();

const sendTextSchema = z.object({
  to: z.string().trim().min(8).max(32),
  text: z.string().trim().min(1).max(4_096),
  messageId: clientMessageIdSchema,
});

const sendImageSchema = z
  .object({
    to: z.string().trim().min(8).max(32),
    imageUrl: z.string().trim().url().optional(),
    base64: z.string().min(1).optional(),
    caption: z.string().max(1_024).optional().default(""),
    mimetype: z.string().trim().max(100).optional(),
    messageId: clientMessageIdSchema,
  })
  .refine((value) => Boolean(value.imageUrl) !== Boolean(value.base64), {
    message: "Envía imageUrl o base64, pero no ambos.",
    path: ["imageUrl"],
  });

const sendDocumentSchema = z
  .object({
    to: z.string().trim().min(8).max(32),
    pdfUrl: z.string().trim().url().optional(),
    base64: z.string().min(1).optional(),
    filename: z.string().trim().min(1).max(160),
    caption: z.string().max(1_024).optional().default(""),
    mimetype: z.string().trim().max(100).optional(),
    messageId: clientMessageIdSchema,
  })
  .refine((value) => Boolean(value.pdfUrl) !== Boolean(value.base64), {
    message: "Envía pdfUrl o base64, pero no ambos.",
    path: ["pdfUrl"],
  });

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .join("; ");
    throw new BridgeError(400, "INVALID_BODY", detail);
  }
  return result.data;
}

function safePhone(raw: string): string {
  try {
    return normalizePhoneE164(raw);
  } catch (error) {
    throw new BridgeError(400, "INVALID_PHONE", errorMessage(error));
  }
}

function detectImageMime(buffer: Buffer): string | undefined {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") return "image/gif";
  }
  if (buffer.length >= 12) {
    const riff = buffer.subarray(0, 4).toString("ascii");
    const webp = buffer.subarray(8, 12).toString("ascii");
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  return undefined;
}

function safeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  if (!cleaned) return "documento.pdf";
  return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned}.pdf`;
}

function isPdf(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

function actorKey(request: FastifyRequest): string {
  const raw = request.headers["x-wa-actor-id"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value?.slice(0, 120) || request.ip || "unknown";
}

export function registerMessageRoutes(
  app: FastifyInstance,
  manager: WhatsAppManager,
  limiter: SlidingWindowRateLimiter,
): void {
  const rateLimit = async (request: FastifyRequest, reply: FastifyReply) => {
    const decision = limiter.check(actorKey(request));
    reply.header("X-RateLimit-Limit", config.WA_RATE_LIMIT_MAX);
    reply.header("X-RateLimit-Remaining", decision.remaining);
    if (!decision.allowed) {
      reply.header("Retry-After", Math.max(1, Math.ceil(decision.retryAfterMs / 1_000)));
      throw new BridgeError(
        429,
        "RATE_LIMITED",
        "Demasiados mensajes en poco tiempo. Espera un momento antes de reintentar.",
      );
    }
  };

  app.post("/messages/send", { preHandler: rateLimit }, async (request) => {
    const body = parseBody(sendTextSchema, request.body);
    const to = safePhone(body.to);
    const messageId = await manager.sendText(to, body.text, body.messageId);
    return { ok: true, messageId, status: "sent", to, timestamp: new Date().toISOString() };
  });

  app.post("/messages/send-image", { preHandler: rateLimit }, async (request) => {
    const body = parseBody(sendImageSchema, request.body);
    const to = safePhone(body.to);

    let media: { buffer: Buffer; mimeType?: string };
    if (body.base64) {
      media = decodeBase64Media(body.base64, config.WA_MEDIA_MAX_BYTES);
    } else {
      media = await fetchRemoteMedia(body.imageUrl as string, {
        maxBytes: config.WA_MEDIA_MAX_BYTES,
        allowedHosts: config.mediaHostAllowlist,
      });
    }

    const mimeType =
      detectImageMime(media.buffer) ?? body.mimetype ?? media.mimeType ?? "image/jpeg";
    if (!mimeType.toLowerCase().startsWith("image/")) {
      throw new BridgeError(400, "INVALID_MEDIA", "El archivo enviado no es una imagen válida.");
    }

    const messageId = await manager.sendImage(to, media.buffer, body.caption, mimeType, body.messageId);
    return {
      ok: true,
      messageId,
      status: "sent",
      to,
      timestamp: new Date().toISOString(),
    };
  });

  app.post("/messages/send-document", { preHandler: rateLimit }, async (request) => {
    const body = parseBody(sendDocumentSchema, request.body);
    const to = safePhone(body.to);

    let media: { buffer: Buffer };
    if (body.base64) {
      media = decodeBase64Media(body.base64, config.WA_MEDIA_MAX_BYTES);
    } else {
      media = await fetchRemoteMedia(body.pdfUrl as string, {
        maxBytes: config.WA_MEDIA_MAX_BYTES,
        allowedHosts: config.mediaHostAllowlist,
      });
    }

    if (!isPdf(media.buffer)) {
      throw new BridgeError(400, "INVALID_MEDIA", "El documento no es un PDF válido.");
    }

    const messageId = await manager.sendDocument(
      to,
      media.buffer,
      safeFileName(body.filename),
      body.caption,
      "application/pdf",
      body.messageId,
    );
    return {
      ok: true,
      messageId,
      status: "sent",
      to,
      timestamp: new Date().toISOString(),
    };
  });

  app.get<{ Params: { messageId: string } }>("/messages/status/:messageId", async (request) => {
    if (!request.params.messageId?.trim()) {
      throw new BridgeError(400, "INVALID_MESSAGE_ID", "messageId es obligatorio.");
    }
    return manager.getMessageStatus(request.params.messageId);
  });
}
