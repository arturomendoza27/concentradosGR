"use client";

import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import {
  ChevronRight,
  ClipboardList,
  PackageCheck,
  ScanLine,
  Truck,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { can } from "@/lib/domain/permissions";
import { ORDER_STATUS_LABELS } from "@/lib/domain/labels";
import { formatDate, formatMoney, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/lib/auth/auth-store";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { PermissionDenied } from "@/components/auth/permission-denied";

const RECEIVABLE = ["SENT", "PARTIALLY_RECEIVED", "RECEIVED"];

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function ReceptionPage() {
  const user = useAuthStore((state) => state.user);

  const data = useLiveQuery(async () => {
    const orders = (await db.purchaseOrders.toArray())
      .filter((order) => RECEIVABLE.includes(order.status))
      .sort((a, b) => {
        if (a.status === "SENT" && b.status !== "SENT") return -1;
        if (b.status === "SENT" && a.status !== "SENT") return 1;
        return b.createdAt.localeCompare(a.createdAt);
      });
    const orderIds = orders.map((order) => order.id);
    const items = orderIds.length
      ? await db.purchaseOrderItems.where("orderId").anyOf(orderIds).toArray()
      : [];
    const receipts = (await db.receipts.toArray())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);
    return { orders, items, receipts };
  }, []);

  if (!user) return null;
  if (!can(user.role, "receipts.manage")) {
    return (
      <PermissionDenied
        title="La recepción de mercancía es de bodega o del dueño"
        description="Los cajeros no registran entradas de inventario. Tu rol actual no incluye esta tarea."
      />
    );
  }

  const itemsByOrder = new Map<string, NonNullable<typeof data>["items"]>();
  for (const item of data?.items ?? []) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }

  return (
    <div>
      <PageHeader
        eyebrow="Bodega"
        title="Recepción de mercancía"
        description="Registra lo que realmente llegó: bultos completos, pesos reales, faltantes, dañados convertidos a granel y productos no pedidos."
        actions={
          <Link href="/ocr" className={buttonClasses({ variant: "secondary", size: "md" })}>
            <ScanLine className="h-4 w-4" aria-hidden />
            Factura OCR
          </Link>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-ink">Pedidos por recibir</h2>
            <Badge tone="amber">{data?.orders.length ?? 0}</Badge>
          </div>

          {!data ? (
            <div className="space-y-3">
              {[0, 1].map((index) => (
                <div key={index} className="h-36 animate-pulse rounded-3xl bg-white/70" />
              ))}
            </div>
          ) : data.orders.length === 0 ? (
            <EmptyState
              icon={<PackageCheck className="h-6 w-6" aria-hidden />}
              title="No hay pedidos pendientes"
              description="Cuando envíes un pedido a un proveedor aparecerá aquí para registrar su recepción. Si llegó una factura sin pedido, usa Factura OCR."
              action={
                <Link href="/pedidos/nuevo" className={buttonClasses({ variant: "secondary" })}>
                  Crear un pedido
                </Link>
              }
            />
          ) : (
            <div className="space-y-3">
              {data.orders.map((order) => {
                const items = itemsByOrder.get(order.id) ?? [];
                const requested = items.reduce((sum, item) => sum + item.requestedBase, 0);
                const received = items.reduce((sum, item) => sum + item.receivedBase, 0);
                const progress = requested > 0 ? Math.min(100, (received / requested) * 100) : 0;
                return (
                  <Card key={order.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-display text-xl font-semibold tracking-tight text-ink">{order.number}</p>
                          <Badge tone={order.status === "SENT" ? "info" : order.status === "PARTIALLY_RECEIVED" ? "warning" : "success"}>
                            {ORDER_STATUS_LABELS[order.status]}
                          </Badge>
                        </div>
                        <p className="mt-1 flex items-center gap-1.5 truncate text-sm font-medium text-ink/55">
                          <Truck className="h-3.5 w-3.5 text-ink/35" aria-hidden />
                          {order.supplierName}
                        </p>
                        <p className="mt-1 text-xs text-ink/40">
                          {items.length} producto(s) · {formatMoney(order.totalCents)} estimado
                          {order.expectedDate ? ` · entrega ${formatDate(order.expectedDate)}` : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-display text-2xl font-semibold leading-none text-ink">
                          {formatQty(received)} <span className="text-sm font-medium text-ink/35">/ {formatQty(requested)} base</span>
                        </p>
                        <p className="mt-1 text-xs text-ink/40">{Math.round(progress)} % recibido</p>
                      </div>
                    </div>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-stone-100">
                      <div className="h-full rounded-full bg-forest-600 transition-all" style={{ width: `${Math.max(progress, requested > 0 ? 2 : 0)}%` }} />
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink/40">
                        {items.slice(0, 3).map((item) => (
                          <span key={item.id} className="inline-flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 rounded-full bg-forest-500/60" />
                            {item.productName}
                          </span>
                        ))}
                        {items.length > 3 ? <span>+{items.length - 3} más</span> : null}
                      </div>
                      <Link
                        href={`/recepcion/${order.id}`}
                        className={buttonClasses({ variant: order.status === "RECEIVED" ? "secondary" : "primary", size: "sm" })}
                      >
                        <PackageCheck className="h-4 w-4" aria-hidden />
                        {order.status === "RECEIVED" ? "Recepción adicional" : "Registrar recepción"}
                        <ChevronRight className="h-4 w-4" aria-hidden />
                      </Link>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-ink">Últimas recepciones</h2>
          </div>
          <Card>
            <CardHeader
              title="Historial"
              description="Cada recepción tiene su factura, su valor de inventario y su cuenta por pagar."
              action={<Badge tone="outline">{data?.receipts.length ?? 0}</Badge>}
            />
            <div className="p-5 pt-3 sm:p-6 sm:pt-3">
              {!data ? (
                <div className="h-40 animate-pulse rounded-2xl bg-stone-100" />
              ) : data.receipts.length === 0 ? (
                <EmptyState
                  className="border-0 bg-stone-50/70 py-8"
                  icon={<ClipboardList className="h-6 w-6" aria-hidden />}
                  title="Sin recepciones todavía"
                  description="Aquí verás cada CMR con su factura y su valor."
                />
              ) : (
                <div className="space-y-2">
                  {data.receipts.map((receipt) => {
                    const linkedOrder = receipt.orderId
                      ? data.orders.find((order) => order.id === receipt.orderId)
                      : null;
                    const content = (
                      <div className="flex items-center gap-3 rounded-2xl border border-ink/[0.05] px-3.5 py-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
                          <PackageCheck className="h-4 w-4" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-2 text-sm font-bold text-ink">
                            {receipt.number}
                            <Badge tone={receipt.source === "OCR" ? "info" : "outline"}>
                              {receipt.source === "OCR" ? "OCR" : receipt.source === "ORDER" ? "CMR" : "Manual"}
                            </Badge>
                          </p>
                          <p className="mt-0.5 truncate text-xs text-ink/45">
                            {receipt.supplierName} · factura {receipt.invoiceNumber}
                          </p>
                          <p className="mt-0.5 text-[11px] text-ink/35">{formatDate(receipt.receivedAt)}</p>
                        </div>
                        <p className="shrink-0 text-right text-sm font-bold text-ink">{formatMoney(receipt.invoiceTotalCents)}</p>
                      </div>
                    );
                    return receipt.orderId ? (
                      <Link key={receipt.id} href={`/pedidos/${receipt.orderId}`} className="block rounded-2xl transition hover:bg-stone-50">
                        {content}
                      </Link>
                    ) : (
                      <div key={receipt.id}>{content}</div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
          <div className="mt-4 rounded-3xl border border-forest-700/10 bg-forest-50/50 p-5">
            <p className="text-sm font-bold text-forest-900">Regla de oro del CMR</p>
            <p className="mt-1.5 text-xs leading-relaxed text-ink/55">
              Si un bulto llega abierto o dañado, conviértelo a granel con su peso real. No entra como bulto cerrado,
              pero sí suma al inventario, al costo por kilo y a la cuenta por pagar.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
