import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import pino from "pino";
import { registerSecurity } from "./auth.js";
import { WhatsAppManager } from "./baileys.js";
import { config } from "./config.js";
import { registerMessageRoutes } from "./routes/messages.js";
import { registerSessionRoutes } from "./routes/session.js";
import { createSessionMetadataSync } from "./supabase-meta.js";
import { BridgeError } from "./utils/errors.js";
import { SlidingWindowRateLimiter } from "./utils/rate-limit.js";

const logger = pino({
  level: config.WA_LOG_LEVEL,
  name: "wa-bridge",
  redact: {
    paths: ["req.headers.authorization", "headers.authorization", "*.authorization"],
    censor: "[redacted]",
  },
});

const app = Fastify({
  // Fastify's logger instance creates a generic instance type that makes the
  // route modules depend on pino internals. We keep the Fastify logger off and
  // use the same pino logger directly for the bridge and Baileys.
  logger: false,
  trustProxy: true,
  bodyLimit: config.maxBodyBytes,
});

if (config.allowedOrigins.length > 0) {
  await app.register(cors, {
    origin: config.allowedOrigins,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: [
      "Authorization",
      "Content-Type",
      "X-WA-Actor-Id",
      "X-WA-Actor-Role",
      "X-WA-Actor-Name",
    ],
    exposedHeaders: ["X-RateLimit-Limit", "X-RateLimit-Remaining", "Retry-After"],
  });
}

registerSecurity(app);

app.setErrorHandler((error: unknown, request, reply) => {
  if (error instanceof BridgeError) {
    logger.warn(
      { code: error.code, statusCode: error.statusCode, method: request.method, url: request.url },
      error.message,
    );
    reply.code(error.statusCode).send({
      error: { code: error.code, message: error.message },
    });
    return;
  }

  const fastifyError = error as { statusCode?: number; code?: string; message?: string };
  const statusCode = fastifyError.statusCode ?? 500;
  if (statusCode === 413) {
    reply.code(413).send({
      error: {
        code: "BODY_TOO_LARGE",
        message: "El contenido enviado supera el tamaño máximo permitido.",
      },
    });
    return;
  }
  if (statusCode >= 400 && statusCode < 500) {
    logger.warn(
      { err: error, method: request.method, url: request.url },
      "Client error in wa-bridge",
    );
    reply.code(statusCode).send({
      error: { code: fastifyError.code ?? "BAD_REQUEST", message: fastifyError.message ?? "Solicitud inválida." },
    });
    return;
  }

  logger.error({ err: error, method: request.method, url: request.url }, "Unhandled wa-bridge error");
  reply.code(500).send({
    error: { code: "INTERNAL_ERROR", message: "Error interno del wa-bridge." },
  });
});

app.setNotFoundHandler((_request, reply) => {
  reply.code(404).send({ error: { code: "NOT_FOUND", message: "Ruta no encontrada." } });
});

const manager = new WhatsAppManager(
  {
    authDir: path.resolve(config.WA_AUTH_DIR),
    autoConnect: config.autoConnect,
    pairingIdleMs: config.WA_PAIRING_IDLE_MS,
    reconnectBaseMs: config.WA_RECONNECT_BASE_MS,
    reconnectMaxMs: config.WA_RECONNECT_MAX_MS,
    onMetadata: createSessionMetadataSync(logger),
  },
  logger,
);

const limiter = new SlidingWindowRateLimiter(config.WA_RATE_LIMIT_MAX, config.WA_RATE_LIMIT_WINDOW_MS);
const startedAt = Date.now();

app.get("/health", async () => ({
  ok: true,
  service: "wa-bridge",
  status: manager.getSnapshot(false).status,
  uptimeSeconds: Math.floor((Date.now() - startedAt) / 1_000),
}));

registerSessionRoutes(app, manager);
registerMessageRoutes(app, manager, limiter);

await manager.init();

await app.listen({ host: config.HOST, port: config.PORT });
logger.info({ host: config.HOST, port: config.PORT }, "wa-bridge listening");

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down wa-bridge");
  void Promise.allSettled([manager.stop(), app.close()]).finally(() => {
    process.exit(0);
  });
  setTimeout(() => {
    logger.warn("Forced shutdown after timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled promise rejection");
});
