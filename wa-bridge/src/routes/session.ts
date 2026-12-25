import type { FastifyInstance } from "fastify";
import type { WhatsAppManager } from "../baileys.js";
import { config } from "../config.js";
import type { WhatsAppSessionSnapshot } from "../types.js";

export function registerSessionRoutes(app: FastifyInstance, manager: WhatsAppManager): void {
  app.get("/session/status", async () => manager.getSnapshot(false));

  app.get("/session/qr", async () => {
    const snapshot = await manager.waitForQr(config.WA_PAIRING_WAIT_MS);
    return {
      ...snapshot,
      retryAfterMs: snapshot.qr || snapshot.status === "connected" ? null : 2_500,
    };
  });

  app.post("/session/logout", async () => {
    await manager.logout();
    return manager.getSnapshot(false);
  });

  app.post("/session/pairing/stop", async () => {
    await manager.cancelPairing();
    return manager.getSnapshot(false);
  });

  app.get("/session/events", (_request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const write = (event: string, data: WhatsAppSessionSnapshot | { status: string }) => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    write("update", manager.getSnapshot(true));

    const onUpdate = (snapshot: WhatsAppSessionSnapshot) => write("update", snapshot);
    manager.on("update", onUpdate);

    const keepalive = setInterval(() => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return;
      reply.raw.write(": ping\n\n");
    }, config.WA_SSE_KEEPALIVE_MS);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(keepalive);
      manager.off("update", onUpdate);
      if (!reply.raw.writableEnded && !reply.raw.destroyed) {
        reply.raw.end();
      }
    };

    // reply.raw close fires when the SSE client disconnects (unlike the
    // incoming request 'close' event, which can fire after the GET is read).
    reply.raw.on("close", cleanup);
    reply.raw.on("error", cleanup);
  });
}
