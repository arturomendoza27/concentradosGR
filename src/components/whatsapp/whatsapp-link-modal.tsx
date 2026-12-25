"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  Smartphone,
} from "lucide-react";
import type { WhatsAppSessionState } from "@/lib/whatsapp/types";
import { WHATSAPP_SESSION_LABELS, WHATSAPP_SESSION_TONES } from "@/lib/whatsapp/labels";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

export interface WhatsAppLinkModalProps {
  open: boolean;
  onClose: () => void;
  session: WhatsAppSessionState | null;
  error: string | null;
  /** True while the bridge is starting a socket or rotating the QR. */
  busy?: boolean;
  onRequestQr: () => Promise<void> | void;
  onLogout: () => Promise<void> | void;
}

/**
 * Presentational modal for linking the business WhatsApp. It receives the
 * session from useWhatsAppSession (rather than creating a second SSE stream)
 * and renders the rotating Baileys QR. The page owns the pairing lifecycle.
 */
export function WhatsAppLinkModal({
  open,
  onClose,
  session,
  error,
  busy = false,
  onRequestQr,
  onLogout,
}: WhatsAppLinkModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const status = session?.status ?? "disconnected";
  const connected = status === "connected";
  const qr = session?.qr ?? null;

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas || !qr) {
      setQrError(null);
      return;
    }
    let cancelled = false;
    setQrError(null);
    void QRCode.toCanvas(canvas, qr, {
      width: 280,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#0F5C4A", light: "#FFFFFF" },
    }).catch((caught) => {
      if (!cancelled) {
        setQrError(caught instanceof Error ? caught.message : "No se pudo dibujar el código QR.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, qr]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } catch {
      // The page/hook exposes the error message; the modal stays open.
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Vincular WhatsApp"
      description="Conecta la cuenta del negocio como dispositivo vinculado para enviar tickets, pedidos y recordatorios."
      size="md"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cerrar
          </Button>
          {connected ? (
            <Button
              variant="danger"
              loading={loggingOut}
              leftIcon={<LogOut className="h-4 w-4" aria-hidden />}
              onClick={() => void handleLogout()}
            >
              Cerrar sesión y desvincular
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={busy}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
              onClick={() => void onRequestQr()}
            >
              {qr ? "Actualizar código" : "Generar código QR"}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-stone-50 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
            <MessageCircle className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-ink">WhatsApp del negocio</p>
            <p className="mt-0.5 truncate text-xs text-ink/45">
              {session?.pushName ?? session?.phoneNumber ?? "Sesión de dispositivo vinculado"}
            </p>
          </div>
        </div>
        <Badge tone={WHATSAPP_SESSION_TONES[status]} dot>
          {WHATSAPP_SESSION_LABELS[status]}
        </Badge>
      </div>

      {error ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      ) : null}

      {session?.lastError ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
          <span>{session.lastError}</span>
        </div>
      ) : null}

      {connected ? (
        <div className="mt-5 rounded-3xl border border-emerald-200 bg-emerald-50/70 px-5 py-7 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-600 text-white">
            <CheckCircle2 className="h-7 w-7" aria-hidden />
          </span>
          <p className="mt-4 font-display text-2xl font-semibold text-emerald-950">WhatsApp conectado</p>
          <p className="mt-1.5 text-sm text-emerald-900/70">
            {session?.phoneNumber ? `Conectado como ${session.phoneNumber}` : "Sesión activa"}
            {session?.pushName ? ` · ${session.pushName}` : ""}
          </p>
          {session?.linkedAt ? (
            <p className="mt-2 text-xs text-emerald-900/45">
              Vinculado el {formatDateTime(session.linkedAt)}
            </p>
          ) : null}
          <p className="mx-auto mt-4 max-w-sm text-xs leading-relaxed text-emerald-900/55">
            El dispositivo queda vinculado en este puente. Para revocarlo también puedes hacerlo desde la app de
            WhatsApp en Dispositivos vinculados.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-5 rounded-3xl border border-ink/[0.07] bg-white p-5">
            <div className="mx-auto flex min-h-[292px] w-full max-w-[320px] items-center justify-center rounded-2xl border border-dashed border-ink/10 bg-stone-50/70">
              {qr ? (
                <div className="rounded-2xl bg-white p-3 shadow-sm">
                  <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label="Código QR para vincular WhatsApp"
                    className="block h-[280px] w-[280px]"
                  />
                </div>
              ) : qrError ? (
                <div className="max-w-[240px] text-center">
                  <AlertTriangle className="mx-auto h-7 w-7 text-amber-500" aria-hidden />
                  <p className="mt-2 text-sm font-semibold text-ink">No se pudo generar el QR</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink/45">{qrError}</p>
                </div>
              ) : (
                <div className="text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-forest-700 shadow-sm">
                    {busy ? (
                      <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
                    ) : (
                      <QrCode className="h-6 w-6" aria-hidden />
                    )}
                  </span>
                  <p className="mt-3 text-sm font-semibold text-ink">
                    {busy ? "Generando código QR…" : "Aún no hay un código QR"}
                  </p>
                  <p className="mt-1 max-w-[230px] text-xs leading-relaxed text-ink/45">
                    {status === "logged_out"
                      ? "La sesión se cerró. Genera un código nuevo para volver a vincular."
                      : "Pulsa Generar código QR y escanéalo desde el teléfono del negocio."}
                  </p>
                </div>
              )}
            </div>
            {qr ? (
              <p className="mt-3 text-center text-[11px] leading-relaxed text-ink/40">
                El código se renueva automáticamente cada ~20 segundos. No cierres esta ventana hasta terminar.
              </p>
            ) : null}
          </div>

          <div className="mt-5 space-y-2.5 rounded-2xl bg-forest-50/60 px-4 py-3 text-xs leading-relaxed text-forest-950/70">
            <p className="flex items-start gap-2">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-forest-700 text-[10px] font-bold text-white">1</span>
              Abre WhatsApp en el teléfono del negocio.
            </p>
            <p className="flex items-start gap-2">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-forest-700 text-[10px] font-bold text-white">2</span>
              Ve a Ajustes → Dispositivos vinculados → Vincular un dispositivo.
            </p>
            <p className="flex items-start gap-2">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-forest-700 text-[10px] font-bold text-white">3</span>
              Apunta la cámara al código QR de esta pantalla.
            </p>
          </div>

        </>
      )}

      <div className="mt-4 flex items-start gap-2 rounded-2xl bg-amber-50/70 px-4 py-3 text-[11px] leading-relaxed text-amber-900/70">
        <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
        <span>
          Esta vinculación usa WhatsApp Web mediante Baileys, no la API oficial de Meta. Usa una cuenta dedicada al
          negocio y evita envíos masivos. El código QR y las credenciales de sesión nunca se envían al navegador: los
          administra el microservicio.
        </span>
      </div>
    </Modal>
  );
}
