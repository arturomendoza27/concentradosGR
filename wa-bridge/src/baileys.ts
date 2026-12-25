import { EventEmitter } from "node:events";
import { mkdir } from "node:fs/promises";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type ConnectionState,
  type WAMessageUpdate,
  type MessageUserReceiptUpdate,
  type WASocket,
  type WAVersion,
} from "@whiskeysockets/baileys";
import type { Logger } from "pino";
import { BridgeError, errorMessage } from "./utils/errors.js";
import { normalizePhoneE164, toWhatsAppJid } from "./utils/phone.js";
import {
  authDirectoryHasRegisteredCreds,
  clearAuthDirectory,
  SessionMetaStore,
  type SessionMeta,
} from "./session-meta.js";
import type {
  MessageDeliveryStatus,
  WhatsAppSessionSnapshot,
  WhatsAppSessionStatus,
} from "./types.js";

export interface WhatsAppManagerOptions {
  authDir: string;
  autoConnect: boolean;
  pairingIdleMs: number;
  reconnectBaseMs: number;
  reconnectMaxMs: number;
  onMetadata?: (snapshot: WhatsAppSessionSnapshot) => void | Promise<void>;
}

type DeliveryState = MessageDeliveryStatus["status"];

type ExtendedConnectionUpdate = Partial<ConnectionState> & {
  passkeyRequired?: boolean;
  loginFailure?: {
    kind?: string;
    reason?: string | number;
    message?: string;
    expiresAt?: string | number;
  };
};

const STATUS_BY_CODE: Record<number, DeliveryState> = {
  0: "failed",
  1: "queued",
  2: "sent",
  3: "delivered",
  4: "read",
  5: "played",
};

const PERMANENT_DISCONNECTS = new Set<number>([
  DisconnectReason.forbidden,
  DisconnectReason.multideviceMismatch,
  DisconnectReason.connectionReplaced,
]);

function statusCodeOf(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const withOutput = error as { output?: { statusCode?: unknown } };
  const code = withOutput.output?.statusCode;
  return typeof code === "number" ? code : undefined;
}

function describeDisconnect(statusCode: number | undefined): string {
  switch (statusCode) {
    case DisconnectReason.connectionClosed:
      return "WhatsApp cerró la conexión. Reintentando…";
    case DisconnectReason.connectionLost:
    case DisconnectReason.timedOut:
      return "Se perdió la conexión con WhatsApp. Reintentando…";
    case DisconnectReason.restartRequired:
      return "WhatsApp pidió reiniciar la conexión después de vincular. Reconectando…";
    case DisconnectReason.badSession:
      return "WhatsApp reportó una sesión interna con error. Reconectando…";
    case DisconnectReason.unavailableService:
      return "El servicio de WhatsApp no está disponible. Reconectando…";
    case DisconnectReason.forbidden:
      return "WhatsApp bloqueó o restringió este número. Revisa la cuenta antes de reintentar.";
    case DisconnectReason.multideviceMismatch:
      return "WhatsApp rechazó este dispositivo vinculado. Vuelve a vincular con un QR nuevo.";
    case DisconnectReason.connectionReplaced:
      return "Otra sesión abrió la misma cuenta de WhatsApp. No se reconectará para evitar un conflicto.";
    default:
      return statusCode
        ? `Se cerró la conexión con WhatsApp (código ${statusCode}). Reintentando…`
        : "Se cerró la conexión con WhatsApp. Reintentando…";
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} agotó el tiempo de espera.`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Owns one Baileys socket. We use `autoConnect: false` and `reconnect: false`
 * and create a fresh socket ourselves so backoff, pairing rotation and the
 * logged-out state are explicit and observable through REST/SSE.
 */
export class WhatsAppManager extends EventEmitter {
  private readonly metaStore: SessionMetaStore;
  private readonly logger: Logger;
  private readonly options: WhatsAppManagerOptions;

  private socket: WASocket | null = null;
  private generation = 0;
  private starting = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pairingIdleTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private stopped = false;
  private pairingActive = false;
  private fatalFailure = false;
  private status: WhatsAppSessionStatus = "disconnected";
  private qr: string | null = null;
  private qrUpdatedAt: string | null = null;
  private phoneNumber: string | null = null;
  private pushName: string | null = null;
  private linkedAt: string | null = null;
  private lastError: string | null = null;
  private updatedAt = new Date().toISOString();
  private readonly messageStatuses = new Map<string, DeliveryState>();

  constructor(options: WhatsAppManagerOptions, logger: Logger) {
    super();
    this.options = options;
    this.logger = logger;
    this.metaStore = new SessionMetaStore(options.authDir);
  }

  /** Load persisted session metadata and auto-connect when credentials exist. */
  async init(): Promise<void> {
    await mkdir(this.options.authDir, { recursive: true });
    const meta = await this.metaStore.read();
    this.phoneNumber = meta.phoneNumber ?? null;
    this.pushName = meta.pushName ?? null;
    this.linkedAt = meta.linkedAt ?? null;
    this.stopped = true;

    if (this.options.autoConnect && (await authDirectoryHasRegisteredCreds(this.options.authDir))) {
      this.stopped = false;
      void this.startSocket();
    }
  }

  /**
   * Start a pairing attempt. While pairing is active the QR is refreshed by
   * Baileys and the bridge keeps the unpaired socket rotating until the modal
   * stops polling or the session connects.
   */
  async requestPairing(): Promise<void> {
    if (this.status === "connected") return;

    if (this.status === "error" || this.status === "logged_out") {
      await this.endCurrentSocket();
    }

    this.stopped = false;
    this.fatalFailure = false;
    this.pairingActive = true;
    this.reconnectAttempt = 0;
    this.refreshPairingIdleTimer();

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (!this.socket && !this.starting) {
      await this.startSocket();
    }
  }

  /** Wait briefly for a QR code, starting pairing when necessary. */
  async waitForQr(waitMs: number): Promise<WhatsAppSessionSnapshot> {
    if (this.isConnected()) return this.getSnapshot(true);
    if (!this.qr) await this.requestPairing();

    const deadline = Date.now() + waitMs;
    while (
      this.qr === null &&
      !this.isConnected() &&
      !this.fatalFailure &&
      Date.now() < deadline
    ) {
      await this.waitForUpdate(Math.min(1_000, Math.max(1, deadline - Date.now())));
    }
    return this.getSnapshot(true);
  }

  private isConnected(): boolean {
    return this.status === "connected";
  }

  /** Stop an unpaired QR attempt after the admin closes the modal. */
  async cancelPairing(): Promise<void> {
    if (this.status === "connected") return;
    this.pairingActive = false;
    this.clearPairingIdleTimer();

    if (await authDirectoryHasRegisteredCreds(this.options.authDir)) return;
    if (!this.socket && !this.starting && !this.reconnectTimer) return;

    this.stopped = true;
    this.fatalFailure = false;
    this.reconnectAttempt = 0;
    await this.endCurrentSocket();
    this.status = "disconnected";
    this.lastError = null;
    this.emitUpdate();
    this.notifyMetadata();
  }

  getSnapshot(includeQr: boolean): WhatsAppSessionSnapshot {
    return {
      status: this.status,
      phoneNumber: this.phoneNumber,
      pushName: this.pushName,
      linkedAt: this.linkedAt,
      qr: includeQr ? this.qr : null,
      qrUpdatedAt: includeQr ? this.qrUpdatedAt : null,
      lastError: this.lastError,
      updatedAt: this.updatedAt,
    };
  }

  async sendText(to: string, text: string, messageId?: string): Promise<string> {
    const socket = this.requireConnected();
    const jid = toWhatsAppJid(to);
    return this.executeSend(() =>
      socket.sendMessage(jid, { text }, messageId ? { messageId } : undefined),
    );
  }

  async sendImage(
    to: string,
    image: Buffer,
    caption: string,
    mimeType?: string,
    messageId?: string,
  ): Promise<string> {
    const socket = this.requireConnected();
    const jid = toWhatsAppJid(to);
    return this.executeSend(() =>
      socket.sendMessage(
        jid,
        {
          image,
          caption,
          ...(mimeType ? { mimetype: mimeType } : {}),
        },
        messageId ? { messageId } : undefined,
      ),
    );
  }

  async sendDocument(
    to: string,
    document: Buffer,
    filename: string,
    caption: string,
    mimeType = "application/pdf",
    messageId?: string,
  ): Promise<string> {
    const socket = this.requireConnected();
    const jid = toWhatsAppJid(to);
    return this.executeSend(() =>
      socket.sendMessage(
        jid,
        {
          document,
          fileName: filename,
          mimetype: mimeType,
          caption,
        },
        messageId ? { messageId } : undefined,
      ),
    );
  }

  private async executeSend(
    send: () => Promise<Awaited<ReturnType<WASocket["sendMessage"]>>>,
  ): Promise<string> {
    try {
      const sent = await send();
      return this.rememberSentMessage(sent);
    } catch (error) {
      if (error instanceof BridgeError) throw error;
      throw new BridgeError(502, "SEND_FAILED", `WhatsApp no pudo enviar el mensaje: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }

  getMessageStatus(messageId: string): MessageDeliveryStatus {
    return { messageId, status: this.messageStatuses.get(messageId) ?? "unknown" };
  }

  async logout(): Promise<void> {
    this.stopped = true;
    this.pairingActive = false;
    this.fatalFailure = false;
    this.clearReconnectTimer();
    this.clearPairingIdleTimer();

    const socket = this.socket;
    const wasConnected = this.status === "connected";
    this.socket = null;
    this.generation += 1;

    if (socket) {
      const hasCredentials = await authDirectoryHasRegisteredCreds(this.options.authDir);
      if (wasConnected && hasCredentials) {
        try {
          await withTimeout(socket.logout("Cierre solicitado desde ConcentradosGR"), 12_000, "Logout de WhatsApp");
        } catch (error) {
          this.logger.warn({ err: error }, "Could not complete remote WhatsApp logout; clearing local auth anyway");
          await socket.end(undefined).catch(() => undefined);
        }
      } else {
        // An unpaired socket has no remote device to unlink; just release it.
        await socket.end(undefined).catch(() => undefined);
      }
    }

    await this.clearAuth();
    this.status = "disconnected";
    this.qr = null;
    this.qrUpdatedAt = null;
    this.lastError = null;
    this.emitUpdate();
    this.notifyMetadata();
  }

  /** Called on process shutdown. It closes the socket without unlinking the device. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.pairingActive = false;
    this.clearReconnectTimer();
    this.clearPairingIdleTimer();
    await this.endCurrentSocket();
    this.status = "disconnected";
    this.qr = null;
    this.qrUpdatedAt = null;
    this.emitUpdate();
  }

  private requireConnected(): WASocket {
    if (this.status !== "connected" || !this.socket) {
      throw new BridgeError(
        409,
        "WA_NOT_CONNECTED",
        "WhatsApp no está vinculado o la conexión está temporalmente cerrada.",
      );
    }
    return this.socket;
  }

  private rememberSentMessage(sent: Awaited<ReturnType<WASocket["sendMessage"]>>): string {
    const messageId = sent?.key?.id;
    if (!messageId) {
      throw new BridgeError(502, "SEND_FAILED", "WhatsApp no devolvió el identificador del mensaje.");
    }
    this.setMessageStatus(messageId, "sent");
    return messageId;
  }

  private async startSocket(): Promise<void> {
    if (this.starting || this.socket || this.stopped) return;
    this.starting = true;
    this.clearReconnectTimer();

    const generation = ++this.generation;
    this.qr = null;
    this.qrUpdatedAt = null;
    this.status = "connecting";
    this.emitUpdate();

    try {
      const { state, saveCreds } = await useMultiFileAuthState(this.options.authDir);

      let version: WAVersion | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch (error) {
        this.logger.warn({ err: error }, "Could not fetch latest Baileys version; using the SDK default");
      }

      const socket = makeWASocket({
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, this.logger),
        },
        ...(version ? { version } : {}),
        logger: this.logger,
        browser: Browsers.ubuntu("Chrome"),
        autoConnect: false,
        reconnect: false,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        getMessage: async () => undefined,
      });

      if (generation !== this.generation) {
        await socket.end(undefined).catch(() => undefined);
        return;
      }

      this.socket = socket;

      socket.ev.on("creds.update", () => {
        void saveCreds().catch((error) => {
          this.logger.warn({ err: error }, "Could not persist Baileys credentials");
        });
      });

      socket.ev.on("connection.update", (update) => {
        if (generation !== this.generation) return;
        void this.handleConnectionUpdate(socket, generation, update).catch((error) => {
          this.logger.error({ err: error }, "Unhandled error while processing connection.update");
        });
      });

      socket.ev.on("messages.update", (updates) => {
        if (generation === this.generation) this.handleMessagesUpdate(updates);
      });

      socket.ev.on("message-receipt.update", (updates) => {
        if (generation === this.generation) this.handleReceiptsUpdate(updates);
      });

      // Events are registered before connect so the first QR cannot be missed.
      void socket.connect().catch((error) => {
        this.logger.debug({ err: error }, "Baileys connect() ended");
      });
    } catch (error) {
      if (generation === this.generation) {
        this.socket = null;
        this.status = "error";
        this.fatalFailure = true;
        this.pairingActive = false;
        this.clearPairingIdleTimer();
        this.lastError = `No se pudo iniciar WhatsApp: ${errorMessage(error)}`;
        this.emitUpdate();
        this.notifyMetadata();
      }
      this.logger.error({ err: error }, "Could not create Baileys socket");
    } finally {
      this.starting = false;
    }
  }

  private async handleConnectionUpdate(
    socket: WASocket,
    generation: number,
    update: Partial<ConnectionState>,
  ): Promise<void> {
    if (generation !== this.generation) return;
    const extended = update as ExtendedConnectionUpdate;

    if (extended.loginFailure) {
      const failure = extended.loginFailure;
      const detail = failure.message ?? (failure.reason !== undefined ? String(failure.reason) : "");
      const until = failure.expiresAt ? ` Hasta: ${String(failure.expiresAt)}.` : "";
      this.lastError = `WhatsApp rechazó el inicio de sesión (${failure.kind ?? "desconocido"})${detail ? `: ${detail}` : ""}.${until}`;
      this.logger.warn({ failure }, "WhatsApp reported a login failure");

      if (failure.kind === "logged-out") {
        this.status = "logged_out";
      } else if (failure.kind === "server-error") {
        this.status = "connecting";
      } else {
        this.status = "error";
        this.fatalFailure = true;
        this.pairingActive = false;
        this.clearPairingIdleTimer();
      }
      this.emitUpdate();
    }

    if (extended.passkeyRequired) {
      this.fatalFailure = true;
      this.pairingActive = false;
      this.clearPairingIdleTimer();
      this.lastError =
        "WhatsApp pidió confirmar la vinculación con una passkey. Baileys todavía no completa ese paso; intenta desde la app de WhatsApp o usa otro número.";
      this.emitUpdate();
    }

    if (extended.reachoutTimeLock?.isActive) {
      this.lastError = `WhatsApp limitó temporalmente el inicio de conversaciones hasta ${String(extended.reachoutTimeLock.timeEnforcementEnds ?? "una fecha no informada")}.`;
      this.emitUpdate();
    }

    if (update.qr) {
      this.qr = update.qr;
      this.qrUpdatedAt = new Date().toISOString();
      this.status = "waiting_qr";
      this.lastError = null;
      this.fatalFailure = false;
      this.emitUpdate();
    }

    if (update.connection === "connecting") {
      if (this.status !== "connected" && this.status !== "waiting_qr") {
        this.status = "connecting";
        this.emitUpdate();
      }
    }

    if (update.connection === "open") {
      const now = new Date().toISOString();
      const user = socket.user;
      this.status = "connected";
      this.qr = null;
      this.qrUpdatedAt = null;
      this.lastError = null;
      this.fatalFailure = false;
      this.pairingActive = false;
      this.reconnectAttempt = 0;
      this.clearPairingIdleTimer();
      this.clearReconnectTimer();
      this.phoneNumber = this.extractPhone(user?.phoneNumber ?? user?.id) ?? this.phoneNumber;
      this.pushName = user?.name ?? user?.notify ?? this.pushName;
      if (update.isNewLogin || !this.linkedAt) this.linkedAt = now;

      const meta: SessionMeta = {
        phoneNumber: this.phoneNumber ?? undefined,
        pushName: this.pushName ?? undefined,
        linkedAt: this.linkedAt ?? undefined,
      };
      try {
        await this.metaStore.write(meta);
      } catch (error) {
        this.logger.warn({ err: error }, "Could not persist session-meta.json");
      }

      this.logger.info(
        { phoneNumber: this.phoneNumber, pushName: this.pushName },
        "WhatsApp session connected",
      );
      this.emitUpdate();
      this.notifyMetadata();
    }

    if (update.connection === "close") {
      await this.handleConnectionClose(generation, update.lastDisconnect?.error);
    }
  }

  private async handleConnectionClose(generation: number, error: unknown): Promise<void> {
    if (generation !== this.generation) return;

    this.socket = null;
    this.qr = null;
    this.qrUpdatedAt = null;
    const statusCode = statusCodeOf(error);

    if (statusCode === DisconnectReason.loggedOut || this.status === "logged_out") {
      await this.handleLoggedOut();
      return;
    }

    if (statusCode && PERMANENT_DISCONNECTS.has(statusCode)) {
      this.stopped = true;
      this.pairingActive = false;
      this.fatalFailure = true;
      this.clearPairingIdleTimer();
      this.status = "error";
      this.lastError = describeDisconnect(statusCode);
      this.logger.warn({ statusCode }, "WhatsApp connection closed permanently");
      this.emitUpdate();
      this.notifyMetadata();
      return;
    }

    if (this.fatalFailure) {
      this.status = "error";
      this.pairingActive = false;
      this.clearPairingIdleTimer();
      this.logger.warn({ statusCode, lastError: this.lastError }, "WhatsApp connection closed after a fatal failure");
      this.emitUpdate();
      this.notifyMetadata();
      return;
    }

    const registered = await authDirectoryHasRegisteredCreds(this.options.authDir);
    if (!registered && !this.pairingActive) {
      this.stopped = true;
      this.status = "disconnected";
      this.lastError = statusCode ? describeDisconnect(statusCode) : null;
      this.logger.info({ statusCode }, "WhatsApp connection closed while no pairing is active");
      this.emitUpdate();
      this.notifyMetadata();
      return;
    }

    this.status = "connecting";
    this.lastError = describeDisconnect(statusCode);
    this.logger.warn({ statusCode, error: errorMessage(error) }, "WhatsApp connection closed; scheduling reconnect");
    this.emitUpdate();
    this.notifyMetadata();

    const immediate = statusCode === DisconnectReason.restartRequired ? 600 : undefined;
    this.scheduleReconnect(immediate);
  }

  private scheduleReconnect(immediateMs?: number): void {
    if (this.stopped || this.reconnectTimer) return;

    const exponential = this.options.reconnectBaseMs * 2 ** Math.min(this.reconnectAttempt, 7);
    const capped = Math.min(this.options.reconnectMaxMs, exponential);
    const jitter = Math.floor(Math.random() * Math.min(1_000, Math.max(1, capped * 0.2)));
    const delay = immediateMs ?? capped + jitter;
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) void this.startSocket();
    }, delay);
  }

  private async handleLoggedOut(): Promise<void> {
    this.stopped = true;
    this.pairingActive = false;
    this.fatalFailure = false;
    this.clearReconnectTimer();
    this.clearPairingIdleTimer();

    this.status = "logged_out";
    this.lastError = "La sesión se cerró desde WhatsApp o se eliminó el dispositivo vinculado. Vuelve a vincular con un QR nuevo.";
    this.logger.warn("WhatsApp session logged out; clearing local auth state");

    await this.clearAuth();
    this.emitUpdate();
    this.notifyMetadata();
  }

  private async clearAuth(): Promise<void> {
    try {
      await clearAuthDirectory(this.options.authDir);
    } catch (error) {
      this.logger.error({ err: error }, "Could not clear the WhatsApp auth directory");
    }
    this.phoneNumber = null;
    this.pushName = null;
    this.linkedAt = null;
    this.qr = null;
    this.qrUpdatedAt = null;
  }

  private async endCurrentSocket(): Promise<void> {
    this.clearReconnectTimer();
    const socket = this.socket;
    this.socket = null;
    this.generation += 1;
    this.qr = null;
    this.qrUpdatedAt = null;
    if (socket) await socket.end(undefined).catch(() => undefined);
  }

  private refreshPairingIdleTimer(): void {
    this.clearPairingIdleTimer();
    this.pairingIdleTimer = setTimeout(() => {
      this.pairingIdleTimer = null;
      void this.expirePairing();
    }, this.options.pairingIdleMs);
  }

  private async expirePairing(): Promise<void> {
    if (this.status === "connected") return;
    this.pairingActive = false;

    if (await authDirectoryHasRegisteredCreds(this.options.authDir)) return;
    if (!this.socket && !this.starting && !this.reconnectTimer) return;

    this.stopped = true;
    this.pairingActive = false;
    this.reconnectAttempt = 0;
    await this.endCurrentSocket();
    this.status = "disconnected";
    this.lastError = null;
    this.logger.info("Pairing window expired without a linked device; stopping QR rotation");
    this.emitUpdate();
    this.notifyMetadata();
  }

  private handleMessagesUpdate(updates: WAMessageUpdate[]): void {
    for (const update of updates) {
      const id = update.key.id;
      const status = update.update.status;
      if (!id || typeof status !== "number") continue;
      if (!update.key.fromMe && !this.messageStatuses.has(id)) continue;
      const mapped = STATUS_BY_CODE[status];
      if (mapped) this.setMessageStatus(id, mapped);
    }
  }

  private handleReceiptsUpdate(updates: MessageUserReceiptUpdate[]): void {
    for (const update of updates) {
      const id = update.key.id;
      if (!id || !this.messageStatuses.has(id)) continue;
      const receipt = update.receipt;
      if (receipt.playedTimestamp) this.setMessageStatus(id, "played");
      else if (receipt.readTimestamp) this.setMessageStatus(id, "read");
      else if (receipt.receiptTimestamp) this.setMessageStatus(id, "delivered");
    }
  }

  private setMessageStatus(messageId: string, status: DeliveryState): void {
    if (!this.messageStatuses.has(messageId) && this.messageStatuses.size >= 2_000) {
      const oldest = this.messageStatuses.keys().next().value;
      if (oldest) this.messageStatuses.delete(oldest);
    }
    this.messageStatuses.set(messageId, status);
  }

  private extractPhone(raw: string | undefined): string | null {
    if (!raw) return null;
    const digits = raw.split("@")[0]?.split(":")[0]?.replace(/\D/g, "") ?? "";
    if (digits.length < 8 || digits.length > 15) return null;
    try {
      return `+${normalizePhoneE164(digits)}`;
    } catch {
      return null;
    }
  }

  private waitForUpdate(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.off("update", onUpdate);
        resolve();
      }, timeoutMs);
      const onUpdate = () => {
        clearTimeout(timer);
        this.off("update", onUpdate);
        resolve();
      };
      this.once("update", onUpdate);
    });
  }

  private emitUpdate(): void {
    this.updatedAt = new Date().toISOString();
    this.emit("update", this.getSnapshot(true));
  }

  private notifyMetadata(): void {
    if (!this.options.onMetadata) return;
    try {
      const result = this.options.onMetadata(this.getSnapshot(false));
      if (result && typeof (result as Promise<void>).then === "function") {
        void (result as Promise<void>).catch((error) => {
          this.logger.warn({ err: error }, "Could not sync WhatsApp session metadata");
        });
      }
    } catch (error) {
      this.logger.warn({ err: error }, "Could not sync WhatsApp session metadata");
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearPairingIdleTimer(): void {
    if (this.pairingIdleTimer) {
      clearTimeout(this.pairingIdleTimer);
      this.pairingIdleTimer = null;
    }
  }
}
