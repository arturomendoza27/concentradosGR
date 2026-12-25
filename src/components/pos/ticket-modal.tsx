"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Download, Loader2, MessageCircle, Share2 } from "lucide-react";
import { renderTicketImage, ticketShareText, type RenderedImage } from "@/lib/print/render";
import { openWhatsApp, shareImageToWhatsApp } from "@/lib/print/share";
import { isWhatsAppEnabled } from "@/lib/whatsapp/api";
import { SendWhatsAppButton } from "@/components/whatsapp/send-whatsapp-button";
import { downloadBlob, formatMoney } from "@/lib/format";
import type { BusinessSettings, SaleResult } from "@/lib/domain/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function TicketModal({
  open,
  onClose,
  result,
  business,
}: {
  open: boolean;
  onClose: () => void;
  result: SaleResult | null;
  business: BusinessSettings;
}) {
  const [image, setImage] = useState<RenderedImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!open || !result) return;
    let cancelled = false;
    setImage(null);
    setError(null);
    setLoading(true);
    renderTicketImage({
      sale: result.sale,
      items: result.items,
      payments: result.payments,
      business,
    })
      .then((rendered) => {
        if (!cancelled) setImage(rendered);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "No se pudo generar la imagen del ticket.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, result, business]);

  if (!result) return null;
  const { sale, items, payments } = result;
  const shareText = ticketShareText({ sale, items, payments, business });
  const whatsappEnabled = isWhatsAppEnabled();

  const share = async () => {
    if (!image) {
      openWhatsApp(`${shareText}\n\n(Te comparto el resumen; la imagen del ticket no se pudo generar en este navegador.)`, sale.customerPhone);
      return;
    }
    setSharing(true);
    try {
      const outcome = await shareImageToWhatsApp({
        blob: image.blob,
        filename: image.filename,
        title: `Ticket ${sale.number}`,
        text: shareText,
        phone: sale.customerPhone,
      });
      if (outcome === "shared") {
        toast.success("Ticket compartido.");
      } else if (outcome === "downloaded") {
        toast.info("Imagen descargada. Adjúntala en el chat de WhatsApp que se abrió.");
      }
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "No se pudo compartir el ticket.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Venta registrada"
      description={`${sale.number} · ${formatMoney(sale.totalCents, { currency: business.currency })}`}
      size="md"
      footer={
        <div className="space-y-2">
          {whatsappEnabled ? (
            <SendWhatsAppButton
              variant="primary"
              size="md"
              className="w-full"
              label="Enviar ticket por WhatsApp"
              recipientType="customer"
              phone={sale.customerPhone}
              recipientName={sale.customerName}
              message={shareText}
              imageDataUrl={image?.dataUrl ?? null}
              relatedEntity={{ type: "sale", id: sale.id }}
              purpose="ticket_venta"
              templateParams={[
                sale.customerName ?? "cliente",
                sale.number,
                formatMoney(sale.totalCents, { currency: business.currency }),
              ]}
              disabled={!image}
            />
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              disabled={!image}
              leftIcon={<Download className="h-4 w-4" aria-hidden />}
              onClick={() => image && downloadBlob(image.blob, image.filename)}
            >
              Imagen
            </Button>
            <Button
              variant={whatsappEnabled ? "secondary" : "primary"}
              size="md"
              className="flex-[1.6]"
              loading={sharing}
              leftIcon={<Share2 className="h-4 w-4" aria-hidden />}
              onClick={() => void share()}
            >
              Compartir manual
            </Button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="mx-auto block min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold text-ink/45 transition hover:bg-ink/5 hover:text-ink"
          >
            Cerrar y hacer otra venta
          </button>
        </div>
      }
    >
      <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 px-4 py-3.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white">
          <CheckCircle2 className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-emerald-900">Cobro guardado sin conexión</p>
          <p className="mt-0.5 text-xs leading-relaxed text-emerald-800/70">
            {sale.changeCents > 0
              ? `Cambio entregado: ${formatMoney(sale.changeCents, { currency: business.currency })}.`
              : sale.creditCents > 0
                ? `Crédito pendiente: ${formatMoney(sale.creditCents, { currency: business.currency })}.`
                : "El pago quedó cuadrado con el total."}
          </p>
        </div>
        {sale.creditCents > 0 ? <Badge tone="warning">Crédito</Badge> : <Badge tone="success">Pagado</Badge>}
      </div>

      <div className="mt-4 overflow-hidden rounded-3xl border border-ink/[0.06] bg-stone-50 p-2">
        {loading ? (
          <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-ink/45">
            <Loader2 className="h-5 w-5 animate-spin text-forest-700" aria-hidden />
            Generando ticket para compartir…
          </div>
        ) : error ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-sm font-semibold text-ink">No se pudo generar la imagen</p>
            <p className="text-xs leading-relaxed text-ink/45">{error}</p>
            <button
              type="button"
              onClick={() => openWhatsApp(shareText, sale.customerPhone)}
              className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-xl bg-forest-700 px-3.5 text-xs font-semibold text-white"
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              Enviar resumen por WhatsApp
            </button>
          </div>
        ) : image ? (
          <div className="max-h-[46dvh] overflow-y-auto rounded-2xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.dataUrl} alt={`Ticket ${sale.number}`} className="mx-auto max-w-full rounded-2xl" />
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => openWhatsApp(shareText, sale.customerPhone)}
        className="mx-auto mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-ink/45 transition hover:bg-ink/5 hover:text-forest-700"
      >
        <MessageCircle className="h-3.5 w-3.5" aria-hidden />
        Enviar solo el texto por WhatsApp
      </button>
    </Modal>
  );
}
