"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, TriangleAlert } from "lucide-react";
import { Modal } from "@/components/ui/modal";

/**
 * Camera barcode scanner. html5-qrcode is loaded on demand so the POS initial bundle
 * stays small. USB/Bluetooth scanners keep using the search input; this component is
 * only for phone or tablet cameras.
 */
export function CameraScanner({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const callbackRef = useRef(onDetected);
  const handledRef = useRef(false);
  const scannerRef = useRef<import("html5-qrcode").Html5Qrcode | null>(null);

  useEffect(() => {
    callbackRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    handledRef.current = false;
    setError(null);
    setStarting(true);

    const start = async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;
        const scanner = new Html5Qrcode("pos-camera-reader", { verbose: false });
        scannerRef.current = scanner;
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 10,
            qrbox: { width: 260, height: 170 },
            aspectRatio: 1.6,
          },
          (decodedText) => {
            if (handledRef.current) return;
            handledRef.current = true;
            callbackRef.current(decodedText);
            void scanner.stop().catch(() => undefined);
          },
          () => undefined,
        );
        if (!cancelled) setStarting(false);
      } catch (caught) {
        if (cancelled) return;
        setStarting(false);
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(
          /permission|denied|notallowed/i.test(message)
            ? "No se concedió permiso para usar la cámara. Habilítalo en el navegador o usa el lector físico."
            : "No se pudo iniciar la cámara. En iPhone, la cámara solo funciona en una PWA instalada o con HTTPS.",
        );
      }
    };

    void start();
    return () => {
      cancelled = true;
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (scanner) {
        scanner
          .stop()
          .then(() => scanner.clear())
          .catch(() => undefined);
      }
    };
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Escanear código de barras"
      description="Apunta la cámara al código del producto. La detección es local, no se envía video a ningún servidor."
      size="md"
    >
      <div className="overflow-hidden rounded-3xl bg-ink">
        <div id="pos-camera-reader" className="min-h-[260px] w-full" />
      </div>
      {starting && !error ? (
        <p className="mt-3 flex items-center justify-center gap-2 text-sm text-ink/50">
          <Camera className="h-4 w-4 animate-pulse" aria-hidden />
          Iniciando cámara…
        </p>
      ) : null}
      {error ? (
        <div className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm leading-relaxed text-amber-900">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>{error}</p>
        </div>
      ) : null}
      <p className="mt-4 text-center text-xs leading-relaxed text-ink/40">
        También puedes escribir el código o usar un lector USB/Bluetooth en la barra de búsqueda.
      </p>
    </Modal>
  );
}
