import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { config } from "./config.js";

/**
 * Apply the shared-secret boundary to every route except the public health
 * probe and CORS preflight. Browser access is intentionally indirect (the PWA
 * calls its Next.js proxy, which authenticates the Supabase user and injects
 * this token). If an Origin header is present, it must be explicitly allowed.
 */
export function registerSecurity(app: FastifyInstance): void {
  const expected = Buffer.from(config.WA_BRIDGE_TOKEN);

  app.addHook("onRequest", async (request, reply) => {
    if (request.method === "OPTIONS") return;
    const path = request.url.split("?")[0];
    if (path === "/health") return;

    const origin = request.headers.origin;
    if (origin && !config.allowedOrigins.includes(origin)) {
      return reply.code(403).send({
        error: { code: "ORIGIN_NOT_ALLOWED", message: "Origen no autorizado para el bridge." },
      });
    }

    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return reply.code(401).send({
        error: { code: "UNAUTHORIZED", message: "Falta el token del bridge." },
      });
    }

    const actual = Buffer.from(header.slice("Bearer ".length).trim());
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return reply.code(401).send({
        error: { code: "UNAUTHORIZED", message: "Token del bridge inválido." },
      });
    }
  });
}
