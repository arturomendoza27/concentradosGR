"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getSessionStatus,
  isWhatsAppEnabled,
  logoutWhatsApp,
  openWhatsAppEventStream,
  requestWhatsAppQr,
  stopWhatsAppPairing,
  WhatsAppApiError,
} from "./api";
import type { WhatsAppSessionState } from "./types";

const TERMINAL_QR_ERRORS = new Set([401, 403, 404, 502, 503]);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "No se pudo consultar WhatsApp.";
}

function shouldStopPairing(error: unknown): boolean {
  return error instanceof WhatsAppApiError && TERMINAL_QR_ERRORS.has(error.status);
}

function shouldStopPairingForStatus(session: WhatsAppSessionState): boolean {
  return session.status === "connected" || session.status === "error" || session.status === "logged_out";
}

export interface UseWhatsAppSessionOptions {
  enabled?: boolean;
}

export interface UseWhatsAppSessionResult {
  session: WhatsAppSessionState | null;
  loading: boolean;
  error: string | null;
  pairing: boolean;
  streamConnected: boolean;
  refresh: () => Promise<void>;
  requestQr: () => Promise<void>;
  cancelPairing: () => Promise<void>;
  logout: () => Promise<void>;
}

/**
 * Real-time WhatsApp session state. The hook consumes the bridge's SSE stream
 * through the authenticated Next.js proxy using fetch streaming (EventSource
 * cannot attach the Supabase Bearer token). A slower status poll and a 2.5s QR
 * poll act as fallbacks for hosts that cap streaming function duration.
 */
export function useWhatsAppSession({
  enabled = isWhatsAppEnabled(),
}: UseWhatsAppSessionOptions = {}): UseWhatsAppSessionResult {
  const [session, setSession] = useState<WhatsAppSessionState | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const pairingRef = useRef(false);

  const updateSession = useCallback((next: WhatsAppSessionState) => {
    setSession(next);
    if (shouldStopPairingForStatus(next)) {
      pairingRef.current = false;
      setPairing(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const next = await getSessionStatus();
      updateSession(next);
      setError(null);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setLoading(false);
    }
  }, [enabled, updateSession]);

  const requestQr = useCallback(async () => {
    if (!enabled) return;
    pairingRef.current = true;
    setPairing(true);
    setError(null);
    try {
      const next = await requestWhatsAppQr();
      updateSession(next);
    } catch (caught) {
      setError(errorText(caught));
      if (shouldStopPairing(caught)) {
        pairingRef.current = false;
        setPairing(false);
      }
    }
  }, [enabled, updateSession]);

  const cancelPairing = useCallback(async () => {
    if (!enabled || !pairingRef.current) return;
    pairingRef.current = false;
    setPairing(false);
    try {
      const next = await stopWhatsAppPairing();
      updateSession(next);
    } catch {
      // Best-effort: the bridge pairing idle timeout also stops QR rotation.
    }
  }, [enabled, updateSession]);

  const logout = useCallback(async () => {
    if (!enabled) return;
    pairingRef.current = false;
    setPairing(false);
    try {
      const next = await logoutWhatsApp();
      updateSession(next);
      setError(null);
    } catch (caught) {
      setError(errorText(caught));
      throw caught;
    }
  }, [enabled, updateSession]);

  // Primary status refresh + fallback poll.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible" && !cancelled) void refresh();
    }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [enabled, refresh]);

  // QR rotation fallback. Baileys emits a fresh QR every ~20s; each `/session/qr`
  // call also keeps the bridge pairing window alive.
  useEffect(() => {
    if (!enabled || !pairing) return;
    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      if (cancelled || !pairingRef.current) return;
      try {
        const next = await requestWhatsAppQr();
        if (cancelled) return;
        updateSession(next);
        setError(null);
      } catch (caught) {
        if (cancelled) return;
        setError(errorText(caught));
        if (shouldStopPairing(caught)) {
          pairingRef.current = false;
          setPairing(false);
          return;
        }
      }
      if (!cancelled && pairingRef.current) {
        timer = window.setTimeout(() => void tick(), 2_500);
      }
    };

    timer = window.setTimeout(() => void tick(), 2_500);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [enabled, pairing, requestWhatsAppQr, updateSession]);

  // SSE stream; it reconnects automatically if the function or network drops.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let controller: AbortController | null = null;
    let reconnectTimer: number | undefined;
    let attempt = 0;

    const scheduleReconnect = () => {
      if (cancelled) return;
      const delay = Math.min(30_000, 2_000 * 2 ** Math.min(attempt, 4));
      attempt += 1;
      reconnectTimer = window.setTimeout(() => void connect(), delay);
    };

    const connect = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const response = await openWhatsAppEventStream(controller.signal);
        if (cancelled) return;
        attempt = 0;
        setStreamConnected(true);
        if (!response.body) throw new Error("El flujo de eventos de WhatsApp no tiene contenido.");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const rawEvent = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            const dataLines = rawEvent
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice("data:".length).trimStart());
            if (dataLines.length === 0) continue;
            try {
              const next = JSON.parse(dataLines.join("\n")) as WhatsAppSessionState;
              if (!cancelled) {
                updateSession(next);
                setError(null);
              }
            } catch {
              // Ignore malformed SSE payloads; the polling fallback stays active.
            }
          }
        }
        if (!cancelled) {
          setStreamConnected(false);
          scheduleReconnect();
        }
      } catch (caught) {
        if (cancelled) return;
        setStreamConnected(false);
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        if (caught instanceof WhatsAppApiError && [401, 403, 503].includes(caught.status)) {
          setError(caught.message);
        }
        scheduleReconnect();
      }
    };

    void connect();
    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, [enabled, updateSession]);

  return {
    session,
    loading,
    error,
    pairing,
    streamConnected,
    refresh,
    requestQr,
    cancelPairing,
    logout,
  };
}
