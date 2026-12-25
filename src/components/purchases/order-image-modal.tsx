"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, Loader2, MessageCircle, Share2, TriangleAlert } from "lucide-react";
import { db } from "@/lib/db/db";
import { useAppStore } from "@/lib/app-store";
import { orderShareText, renderOrderImage, type RenderedImage } from "@/lib/print/render";
import { openWhatsApp, shareImageToWhatsApp } from "@/lib/print/share";
import { isWhatsAppEnabled } from "@/lib/whatsapp/api";
import { SendWhatsAppButton } from "@/components/whatsapp/send-whatsapp-button";
import { downloadBlob, formatMoney } from "@/lib/format";
import type { PurchaseOrder, PurchaseOrderItem, Supplier } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function OrderImageModal({
  onClose,
  order,
  items,
  supplier,
}: {
  onClose: () => void;
  order: PurchaseOrder;
  items: PurchaseOrderItem[];
  supplier: Supplier;
}) {
  const business = useAppStore((state) => state.business);
  const whatsappEnabled = isWhatsAppEnabled();
  const [image, setImage] = useState<RenderedImage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const productIds = useMemo(() => Array.from(new Set(items.map((item) => item.productId))), [items]);
  const products = useLiveQuery(
    async () => (productIds.length ? db.products.where("id").anyOf(productIds).toArray() : []),
    [productIds.join("|")],
  );

  const productUnits = useMemo(() => {
    const units: Record<string, string> = {};
    for (const product of products ?? []) units[product.id] = product.baseUnit;
    return units;
  }, [products]);

  const shareText = useMemo(
    () => orderShareText({ order, items, supplier, business }),
    [order, items, supplier, business],
  );

  useEffect(() => {
    if (!products) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    renderOrderImage({ order, items, supplier, business, productUnits })
      .then((rendered) => {
        if (!cancelled) setImage(rendered);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "No se pudo generar la imagen del pedido.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [order, items, supplier, business, productUnits, products]);

  const share = async () => {
    if (!image) {
      openWhatsApp(`${shareText}\n\n(El resumen del pedido se generó sin imagen en este navegador.)`, supplier.phone);
      return;
    }
    setSharing(true);
    try {
      const outcome = await shareImageToWhatsApp({
        blob: image.blob,
        filename: image.filename,
        title: `Pedido ${order.number}`,
        text: shareText,
        phone: supplier.phone,
      });
      if (outcome === "shared") toast.success("Pedido compartido.");
      else if (outcome === "downloaded") toast.info("Imagen descargada. Adjúntala en el chat que se abrió.");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "No se pudo compartir el pedido.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Pedido listo para compartir"
      description={`${order.number} · ${supplier.name} · ${formatMoney(order.totalCents, { currency: business.currency })}`}
      size="md"
      footer={
        <div className="space-y-2">
          {whatsappEnabled ? (
            <SendWhatsAppButton
              variant="primary"
              size="md"
              className="w-full"
              label="Enviar pedido por WhatsApp"
              recipientType="supplier"
              phone={supplier.phone}
              recipientName={supplier.contactName ?? supplier.name}
              message={shareText}
              imageDataUrl={image?.dataUrl ?? null}
              relatedEntity={{ type: "purchase_order", id: order.id }}
              purpose="pedido_proveedor"
              templateParams={[
                supplier.contactName ?? supplier.name,
                order.number,
                formatMoney(order.totalCents, { currency: business.currency }),
              ]}
              disabled={!image}
            />
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={!image}
              leftIcon={<Download className="h-4 w-4" aria-hidden />}
              onClick={() => image && downloadBlob(image.blob, image.filename)}
            >
              Imagen
            </Button>
            <Button
              variant={whatsappEnabled ? "secondary" : "primary"}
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
            onClick={() => openWhatsApp(shareText, supplier.phone)}
            className="mx-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-ink/45 transition hover:bg-ink/5 hover:text-forest-700"
          >
            <MessageCircle className="h-3.5 w-3.5" aria-hidden />
            Enviar solo el texto
          </button>
        </div>
      }
    >
      <div className="overflow-hidden rounded-3xl border border-ink/[0.06] bg-stone-50 p-2">
        {loading ? (
          <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-ink/45">
            <Loader2 className="h-5 w-5 animate-spin text-forest-700" aria-hidden />
            Diseñando el pedido…
          </div>
        ) : error ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 px-6 text-center">
            <TriangleAlert className="h-6 w-6 text-amber-500" aria-hidden />
            <p className="text-sm font-semibold text-ink">No se pudo generar la imagen</p>
            <p className="text-xs leading-relaxed text-ink/45">{error}</p>
          </div>
        ) : image ? (
          <div className="max-h-[55dvh] overflow-y-auto rounded-2xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.dataUrl} alt={`Pedido ${order.number}`} className="mx-auto max-w-full rounded-2xl" />
          </div>
        ) : null}
      </div>
      <p className="mt-3 text-center text-xs leading-relaxed text-ink/35">
        El PNG incluye logo, datos del negocio, tabla de ítems, totales y un QR para escribirle al proveedor. Se genera
        completamente en tu dispositivo.
      </p>
    </Modal>
  );
}
