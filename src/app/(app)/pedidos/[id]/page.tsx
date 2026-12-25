"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CalendarDays,
  Check,
  CircleDollarSign,
  ClipboardList,
  MessageCircle,
  PackageCheck,
  Paperclip,
  ReceiptText,
  Truck,
  User,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { closePurchaseOrder, sendPurchaseOrder } from "@/lib/domain/purchases";
import { errorMessage } from "@/lib/domain/errors";
import { can } from "@/lib/domain/permissions";
import { INVOICE_STATUS_LABELS, ORDER_STATUS_FLOW, ORDER_STATUS_LABELS } from "@/lib/domain/labels";
import { formatDate, formatDateTime, formatMoney, formatQty } from "@/lib/format";
import { openAttachment } from "@/lib/files";
import { openWhatsApp } from "@/lib/print/share";
import { isWhatsAppEnabled } from "@/lib/whatsapp/api";
import { cn } from "@/lib/utils";
import type { OrderStatus } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/modal";
import { BackLink, EmptyState, PageHeader, StatCard } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { OrderImageModal } from "@/components/purchases/order-image-modal";
import { SendWhatsAppButton } from "@/components/whatsapp/send-whatsapp-button";
import { PermissionDenied } from "@/components/auth/permission-denied";

const STATUS_TONES: Record<OrderStatus, "neutral" | "info" | "warning" | "success" | "forest" | "danger"> = {
  DRAFT: "neutral",
  SENT: "info",
  PARTIALLY_RECEIVED: "warning",
  RECEIVED: "success",
  CLOSED: "forest",
  CANCELLED: "danger",
};

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const user = useAuthStore((state) => state.user);
  const actor = useActor();
  const role = user?.role ?? "CASHIER";
  const whatsappEnabled = isWhatsAppEnabled();

  const data = useLiveQuery(async () => {
    if (!id) return null;
    const order = await db.purchaseOrders.get(id);
    if (!order) return { order: null, items: [], receipts: [], receiptItems: [], invoices: [], supplier: null };
    const [items, receipts, supplier, invoices] = await Promise.all([
      db.purchaseOrderItems.where("orderId").equals(id).toArray(),
      db.receipts.where("orderId").equals(id).toArray(),
      db.suppliers.get(order.supplierId),
      db.supplierInvoices.where("orderId").equals(id).toArray(),
    ]);
    const receiptIds = receipts.map((receipt) => receipt.id);
    const receiptItems = receiptIds.length
      ? await db.receiptItems.where("receiptId").anyOf(receiptIds).toArray()
      : [];
    return {
      order,
      items: items.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.productName.localeCompare(b.productName, "es")),
      receipts: receipts.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      receiptItems,
      invoices: invoices.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      supplier: supplier ?? null,
    };
  }, [id]);

  const [shareOpen, setShareOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const shareOpened = useRef(false);

  useEffect(() => {
    if (!data?.order || data.order.status === "DRAFT" || shareOpened.current || !data.supplier) return;
    const fromQuery = new URLSearchParams(window.location.search).get("compartir") === "1";
    if (!fromQuery) return;
    shareOpened.current = true;
    setShareOpen(true);
    window.history.replaceState({}, "", window.location.pathname);
  }, [data?.order, data?.supplier]);

  if (!user) return null;
  if (!can(user.role, "orders.manage")) {
    return (
      <PermissionDenied
        title="Los pedidos son de bodega o del dueño"
        description="Tu rol no permite ver ni modificar compras a proveedores."
      />
    );
  }

  if (data === undefined || data === null) {
    return (
      <div className="space-y-6">
        <div className="h-24 animate-pulse rounded-3xl bg-white/70" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-28 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-3xl bg-white/70" />
      </div>
    );
  }

  if (!data.order) {
    return (
      <div>
        <BackLink href="/pedidos">Volver a pedidos</BackLink>
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" aria-hidden />}
          title="Pedido no encontrado"
          description="Puede que el enlace ya no sea válido."
          action={
            <Link href="/pedidos" className={buttonClasses({ variant: "primary" })}>
              Ir a pedidos
            </Link>
          }
        />
      </div>
    );
  }

  const order = data.order;
  const supplier = data.supplier;
  const canReceive = can(role, "receipts.manage");
  const totalRequested = data.items.reduce((sum, item) => sum + item.requestedBase, 0);
  const totalReceived = data.items.reduce((sum, item) => sum + item.receivedBase, 0);
  const pendingBase = data.items.reduce((sum, item) => sum + Math.max(0, item.requestedBase - item.receivedBase), 0);
  const receivedValueCents = data.invoices.reduce((sum, invoice) => sum + invoice.totalCents, 0);
  const payableCents = data.invoices.reduce((sum, invoice) => sum + (invoice.totalCents - invoice.paidCents), 0);
  const currentStep = Math.max(0, ORDER_STATUS_FLOW.indexOf(order.status));
  const canReceiveNow = ["SENT", "PARTIALLY_RECEIVED", "RECEIVED"].includes(order.status);
  const canClose = order.status === "RECEIVED" || order.status === "PARTIALLY_RECEIVED";
  const canShare = order.status !== "DRAFT" && order.status !== "CANCELLED" && Boolean(supplier);
  const receiptItemsByReceipt = new Map<string, typeof data.receiptItems>();
  for (const item of data.receiptItems) {
    const list = receiptItemsByReceipt.get(item.receiptId) ?? [];
    list.push(item);
    receiptItemsByReceipt.set(item.receiptId, list);
  }

  const handleSend = async () => {
    if (!actor || sending) return;
    setSending(true);
    try {
      await sendPurchaseOrder(order.id, actor);
      toast.success("Pedido marcado como enviado.");
      setShareOpen(true);
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setSending(false);
    }
  };

  const handleClose = async () => {
    if (!actor || closing) return;
    setClosing(true);
    try {
      await closePurchaseOrder(order.id, actor);
      toast.success("Pedido cerrado.");
      setCloseOpen(false);
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setClosing(false);
    }
  };

  return (
    <div>
      <BackLink href="/pedidos">Volver a pedidos</BackLink>
      <PageHeader
        eyebrow={`${order.supplierName} · ${order.number}`}
        title={order.number}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Creado {formatDate(order.createdAt)} por {order.createdByName}</span>
            {order.expectedDate ? <span>· Entrega {formatDate(order.expectedDate)}</span> : null}
            <Badge tone={STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Badge>
          </span>
        }
        actions={
          <>
            {order.status === "DRAFT" ? (
              <Button
                variant="primary"
                size="md"
                loading={sending}
                leftIcon={<MessageCircle className="h-4 w-4" aria-hidden />}
                onClick={() => void handleSend()}
              >
                Enviar y compartir
              </Button>
            ) : canShare ? (
              <Button
                variant="primary"
                size="md"
                leftIcon={<MessageCircle className="h-4 w-4" aria-hidden />}
                onClick={() => setShareOpen(true)}
              >
                Compartir por WhatsApp
              </Button>
            ) : null}
            {canReceive && canReceiveNow ? (
              <Link
                href={`/recepcion/${order.id}`}
                className={buttonClasses({ variant: order.status === "DRAFT" ? "secondary" : "secondary", size: "md" })}
              >
                <PackageCheck className="h-4 w-4" aria-hidden />
                {order.status === "RECEIVED" ? "Recibir adicional" : "Registrar recepción"}
              </Link>
            ) : null}
            {canClose ? (
              <Button variant="secondary" size="md" leftIcon={<Check className="h-4 w-4" aria-hidden />} onClick={() => setCloseOpen(true)}>
                Cerrar pedido
              </Button>
            ) : null}
          </>
        }
      />

      {order.status !== "CANCELLED" ? (
        <div className="mb-6 overflow-hidden rounded-3xl border border-ink/[0.06] bg-white px-4 py-4 shadow-card sm:px-6">
          <div className="flex items-center justify-between gap-2">
            {ORDER_STATUS_FLOW.map((status, index) => {
              const reached = index <= currentStep;
              const isCurrent = index === currentStep;
              return (
                <div key={status} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                  <div className="flex w-full items-center">
                    <span className={cn("h-0.5 flex-1", index === 0 ? "opacity-0" : reached ? "bg-forest-600" : "bg-ink/10")} />
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold transition",
                        isCurrent
                          ? "border-forest-700 bg-forest-700 text-amber-200"
                          : reached
                            ? "border-forest-600 bg-forest-50 text-forest-700"
                            : "border-ink/10 bg-white text-ink/25",
                      )}
                    >
                      {index + 1}
                    </span>
                    <span className={cn("h-0.5 flex-1", index === ORDER_STATUS_FLOW.length - 1 ? "opacity-0" : index < currentStep ? "bg-forest-600" : "bg-ink/10")} />
                  </div>
                  <p className={cn("text-center text-[10px] font-bold sm:text-xs", reached ? "text-ink/65" : "text-ink/25")}>
                    {ORDER_STATUS_LABELS[status]}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total estimado"
          value={formatMoney(order.totalCents)}
          hint={`${data.items.length} línea${data.items.length === 1 ? "" : "s"} de pedido`}
          icon={<ClipboardList className="h-4 w-4" aria-hidden />}
          tone="forest"
        />
        <StatCard
          label="Recibido"
          value={`${formatQty(totalReceived)} ${data.items[0] ? "unid. base" : "base"}`}
          hint={totalRequested > 0 ? `${Math.min(100, (totalReceived / totalRequested) * 100).toFixed(0)} % de ${formatQty(totalRequested)} solicitadas` : "Sin cantidades"}
          icon={<PackageCheck className="h-4 w-4" aria-hidden />}
          tone="blue"
        />
        <StatCard
          label="Pendiente por recibir"
          value={`${formatQty(pendingBase)} base`}
          hint={`${data.receipts.length} recepción(es) registrada(s)`}
          icon={<Truck className="h-4 w-4" aria-hidden />}
          tone={pendingBase > 0 ? "amber" : "neutral"}
        />
        <StatCard
          label="Cuentas por pagar"
          value={formatMoney(payableCents)}
          hint={`Facturado ${formatMoney(receivedValueCents)} · ${data.invoices.length} factura(s)`}
          icon={<ReceiptText className="h-4 w-4" aria-hidden />}
          tone={payableCents > 0 ? "red" : "neutral"}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_0.65fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Productos pedidos" description="Cantidades solicitadas versus lo que realmente llegó, con la composición de bultos y granel." />
            <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
              {data.items.length === 0 ? (
                <EmptyState className="border-0 py-8" icon={<ClipboardList className="h-6 w-6" aria-hidden />} title="Este pedido no tiene líneas" />
              ) : (
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                      <th className="py-2.5 pr-3 font-bold">Producto</th>
                      <th className="px-3 py-2.5 text-right font-bold">Pedido</th>
                      <th className="px-3 py-2.5 text-right font-bold">Recibido</th>
                      <th className="px-3 py-2.5 text-right font-bold">Faltante</th>
                      <th className="px-3 py-2.5 text-right font-bold">Costo / base</th>
                      <th className="py-2.5 pl-3 text-right font-bold">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item) => {
                      const pending = Math.max(0, item.requestedBase - item.receivedBase);
                      const progress = item.requestedBase > 0 ? Math.min(100, (item.receivedBase / item.requestedBase) * 100) : 0;
                      return (
                        <tr key={item.id} className="border-b border-ink/[0.04] align-top last:border-0">
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-ink">{item.productName}</p>
                            <p className="mt-0.5 text-xs text-ink/40">
                              {item.sacks > 0 ? `${item.sacks} bulto(s)${item.sackPresentationName ? ` de ${item.sackPresentationName}` : ""}` : ""}
                              {item.sacks > 0 && item.bulkBase > 0 ? " + " : ""}
                              {item.bulkBase > 0 ? `${formatQty(item.bulkBase)} a granel` : ""}
                            </p>
                            {item.notes ? <p className="mt-1 text-[11px] italic text-ink/35">{item.notes}</p> : null}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <p className="font-semibold text-ink/70">{formatQty(item.requestedBase)}</p>
                            <p className="mt-0.5 text-[11px] text-ink/35">base</p>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <p className="font-semibold text-ink">{formatQty(item.receivedBase)}</p>
                            <p className="mt-0.5 text-[11px] text-ink/35">
                              {item.receivedSacks} bulto(s){item.receivedBulkBase > 0 ? ` · ${formatQty(item.receivedBulkBase)} granel` : ""}
                            </p>
                            <div className="ml-auto mt-1.5 h-1.5 w-24 overflow-hidden rounded-full bg-stone-100">
                              <div className="h-full rounded-full bg-forest-600" style={{ width: `${progress}%` }} />
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right">
                            {pending > 0.000001 ? (
                              <span className="font-semibold text-amber-700">{formatQty(pending)}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                                <Check className="h-3.5 w-3.5" aria-hidden />
                                Completo
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right text-xs text-ink/55">{formatMoney(item.unitCostBaseCents, { decimals: 2 })}</td>
                          <td className="whitespace-nowrap py-3 pl-3 text-right font-semibold text-ink">{formatMoney(item.totalCents)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Recepciones (CMR)"
              description="Pesos reales, faltantes, bultos dañados convertidos a granel y productos no pedidos."
              action={data.receipts.length > 0 ? <Badge tone="forest">{data.receipts.length}</Badge> : null}
            />
            <div className="p-5 pt-3 sm:p-6 sm:pt-3">
              {data.receipts.length === 0 ? (
                <EmptyState
                  className="border-0 bg-stone-50/70 py-8"
                  icon={<PackageCheck className="h-6 w-6" aria-hidden />}
                  title="Aún no se ha recibido mercancía"
                  description={
                    order.status === "DRAFT"
                      ? "Envía el pedido y, cuando llegue, registra la recepción real."
                      : "Usa “Registrar recepción” para cargar lo que realmente llegó."
                  }
                />
              ) : (
                <div className="space-y-3">
                  {data.receipts.map((receipt) => {
                    const items = receiptItemsByReceipt.get(receipt.id) ?? [];
                    const invoice = data.invoices.find((item) => item.receiptId === receipt.id);
                    return (
                      <div key={receipt.id} className="rounded-2xl border border-ink/[0.06] p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-ink">
                              {receipt.number} <span className="font-medium text-ink/45">· Factura {receipt.invoiceNumber}</span>
                            </p>
                            <p className="mt-0.5 text-xs text-ink/40">
                              {formatDateTime(receipt.receivedAt)} · {receipt.createdByName}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm font-bold text-ink">{formatMoney(receipt.invoiceTotalCents)}</p>
                            {invoice ? (
                              <Badge tone={invoice.status === "PAID" ? "success" : invoice.status === "PARTIAL" ? "warning" : "amber"}>
                                {INVOICE_STATUS_LABELS[invoice.status]}
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-2.5 space-y-1.5 border-t border-ink/[0.05] pt-2.5">
                          {items.map((item) => (
                            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-ink/60">{item.productName}</span>
                              <span className="font-medium text-ink/45">
                                {item.kind === "EXTRA" ? "No pedido · " : ""}
                                {item.closedSacks > 0 ? `${item.closedSacks} bulto(s) × ${formatQty(item.actualWeightPerSackBase)}` : ""}
                                {item.closedSacks > 0 && (item.damagedWeightBase > 0 || item.bulkBase > 0) ? " · " : ""}
                                {item.damagedWeightBase > 0 ? `${formatQty(item.damagedWeightBase)} dañado → granel` : ""}
                                {item.damagedWeightBase > 0 && item.bulkBase > 0 ? " · " : ""}
                                {item.bulkBase > 0 ? `${formatQty(item.bulkBase)} granel` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {receipt.attachmentId && receipt.attachmentName ? (
                            <button
                              type="button"
                              onClick={async () => {
                                const opened = await openAttachment(receipt.attachmentId as string);
                                if (!opened) {
                                  toast.info("El archivo original no está disponible en este dispositivo.");
                                }
                              }}
                              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-stone-100 px-3.5 text-xs font-semibold text-ink/55 transition hover:bg-stone-200 hover:text-ink"
                            >
                              <Paperclip className="h-3.5 w-3.5" aria-hidden />
                              {receipt.attachmentName}
                            </button>
                          ) : null}
                          {whatsappEnabled ? (
                            <SendWhatsAppButton
                              variant="outline"
                              size="sm"
                              className="rounded-full"
                              label="Enviar resumen por WhatsApp"
                              recipientType="supplier"
                              phone={supplier?.phone}
                              recipientName={supplier?.contactName ?? supplier?.name}
                              message={`Hola ${supplier?.contactName ?? supplier?.name ?? ""}, te confirmo la recepción ${receipt.number}${receipt.invoiceNumber ? ` (factura ${receipt.invoiceNumber})` : ""} por ${formatMoney(receipt.invoiceTotalCents)}. Gracias.`}
                              relatedEntity={{ type: "receipt", id: receipt.id }}
                              purpose="cmr_recepcion"
                              templateParams={[
                                supplier?.contactName ?? supplier?.name ?? "proveedor",
                                receipt.number,
                                receipt.invoiceNumber ?? "sin factura",
                                formatMoney(receipt.invoiceTotalCents),
                              ]}
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                openWhatsApp(
                                  `Hola ${supplier?.contactName ?? supplier?.name ?? ""}, te confirmo la recepción ${receipt.number}${receipt.invoiceNumber ? ` (factura ${receipt.invoiceNumber})` : ""} por ${formatMoney(receipt.invoiceTotalCents)}. Gracias.`,
                                  supplier?.phone,
                                )
                              }
                              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-forest-50 px-3.5 text-xs font-semibold text-forest-800 transition hover:bg-forest-100"
                            >
                              <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                              Enviar resumen por WhatsApp
                            </button>
                          )}
                        </div>
                        {receipt.notes ? <p className="mt-2 text-xs italic leading-relaxed text-ink/40">{receipt.notes}</p> : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Proveedor" />
            <div className="space-y-3 px-5 pb-5 text-sm sm:px-6 sm:pb-6">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
                  <Truck className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-ink">{order.supplierName}</p>
                  {supplier?.contactName ? <p className="mt-0.5 text-xs text-ink/45">Contacto: {supplier.contactName}</p> : null}
                </div>
              </div>
              {supplier?.phone ? (
                <p className="flex items-center gap-2 text-xs text-ink/55">
                  <MessageCircle className="h-3.5 w-3.5 text-forest-700" aria-hidden />
                  {supplier.phone}
                </p>
              ) : null}
              {supplier?.email ? (
                <p className="flex items-center gap-2 text-xs text-ink/55">
                  <User className="h-3.5 w-3.5 text-forest-700" aria-hidden />
                  {supplier.email}
                </p>
              ) : null}
              {supplier?.address ? <p className="text-xs leading-relaxed text-ink/40">{supplier.address}</p> : null}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Facturas del proveedor"
              description="Cada recepción genera una cuenta por pagar. La diferencia entre factura y valor de inventario queda señalada."
              action={data.invoices.length > 0 ? <Badge tone="amber">{data.invoices.length}</Badge> : null}
            />
            <div className="space-y-2 p-5 pt-3 sm:p-6 sm:pt-3">
              {data.invoices.length === 0 ? (
                <p className="rounded-2xl bg-stone-50 px-4 py-5 text-center text-xs leading-relaxed text-ink/45">
                  Sin facturas todavía. Se crean al registrar una recepción o al confirmar una factura por OCR.
                </p>
              ) : (
                data.invoices.map((invoice) => (
                  <div key={invoice.id} className="rounded-2xl border border-ink/[0.06] p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-ink">{invoice.number}</p>
                        <p className="mt-0.5 text-[11px] text-ink/40">
                          {formatDate(invoice.invoiceDate)}
                          {invoice.dueDate ? ` · vence ${formatDate(invoice.dueDate)}` : ""}
                        </p>
                      </div>
                      <Badge tone={invoice.status === "PAID" ? "success" : invoice.status === "PARTIAL" ? "warning" : "amber"}>
                        {INVOICE_STATUS_LABELS[invoice.status]}
                      </Badge>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between text-xs">
                      <span className="text-ink/45">
                        Total {formatMoney(invoice.totalCents)} · pagado {formatMoney(invoice.paidCents)}
                      </span>
                      <span className="font-bold text-ink">Saldo {formatMoney(invoice.totalCents - invoice.paidCents)}</span>
                    </div>
                    {invoice.notes ? <p className="mt-2 text-[11px] leading-relaxed text-amber-800">{invoice.notes}</p> : null}
                  </div>
                ))
              )}
              {can(role, "reports.finance") && data.invoices.length > 0 ? (
                <Link href="/reportes?tab=cartera" className="inline-flex items-center gap-1.5 text-xs font-bold text-forest-700 hover:underline">
                  <CircleDollarSign className="h-3.5 w-3.5" aria-hidden />
                  Gestionar pagos en cartera
                </Link>
              ) : null}
            </div>
          </Card>

          {order.notes ? (
            <Card>
              <CardHeader title="Notas del pedido" />
              <p className="px-5 pb-5 text-sm leading-relaxed text-ink/55 sm:px-6 sm:pb-6">{order.notes}</p>
            </Card>
          ) : null}

          <div className="rounded-3xl border border-ink/[0.06] bg-white/60 p-5">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-ink/35">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden />
              Línea de tiempo
            </p>
            <div className="mt-3 space-y-2 text-xs text-ink/50">
              <p>Creado el {formatDateTime(order.createdAt)}</p>
              {order.sentAt ? <p>Enviado el {formatDateTime(order.sentAt)}</p> : null}
              {data.receipts.length > 0 ? <p>{data.receipts.length} recepción(es) registrada(s)</p> : null}
              {order.closedAt ? <p>Cerrado el {formatDateTime(order.closedAt)}</p> : null}
            </div>
          </div>
        </div>
      </div>

      {shareOpen && supplier ? (
        <OrderImageModal
          onClose={() => setShareOpen(false)}
          order={order}
          items={data.items}
          supplier={supplier}
        />
      ) : null}

      <ConfirmDialog
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        onConfirm={handleClose}
        title="¿Cerrar este pedido?"
        description={
          order.status === "PARTIALLY_RECEIVED"
            ? "El pedido tiene faltantes. Al cerrarlo aceptas las diferencias y ya no se podrán registrar más recepciones contra él."
            : "El pedido quedará cerrado. Ya no se podrán registrar más recepciones contra él; las facturas y el kardex se conservan."
        }
        confirmLabel="Cerrar pedido"
        loading={closing}
      />
    </div>
  );
}
