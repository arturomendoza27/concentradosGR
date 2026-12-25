"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { CalendarDays, ChevronRight, ClipboardList, Plus, Search, Truck } from "lucide-react";
import { db } from "@/lib/db/db";
import { can } from "@/lib/domain/permissions";
import { ORDER_STATUS_LABELS } from "@/lib/domain/labels";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { OrderStatus } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { PermissionDenied } from "@/components/auth/permission-denied";

const STATUS_TONES: Record<OrderStatus, "neutral" | "info" | "warning" | "success" | "danger" | "forest"> = {
  DRAFT: "neutral",
  SENT: "info",
  PARTIALLY_RECEIVED: "warning",
  RECEIVED: "success",
  CLOSED: "forest",
  CANCELLED: "danger",
};

const FILTERS: Array<{ value: "ALL" | OrderStatus; label: string }> = [
  { value: "ALL", label: "Todos" },
  { value: "DRAFT", label: "Borradores" },
  { value: "SENT", label: "Enviados" },
  { value: "PARTIALLY_RECEIVED", label: "Parciales" },
  { value: "RECEIVED", label: "Recibidos" },
  { value: "CLOSED", label: "Cerrados" },
];

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function OrdersPage() {
  const user = useAuthStore((state) => state.user);
  const orders = useLiveQuery(() => db.purchaseOrders.orderBy("createdAt").reverse().toArray(), []);
  const [filter, setFilter] = useState<"ALL" | OrderStatus>("ALL");
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const term = fold(search.trim());
    return (orders ?? []).filter((order) => {
      if (filter !== "ALL" && order.status !== filter) return false;
      if (!term) return true;
      return fold(order.number).includes(term) || fold(order.supplierName).includes(term);
    });
  }, [orders, filter, search]);

  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const order of orders ?? []) result.set(order.status, (result.get(order.status) ?? 0) + 1);
    return result;
  }, [orders]);

  if (!user) return null;
  if (!can(user.role, "orders.manage")) {
    return (
      <PermissionDenied
        title="Pedidos es una tarea de bodega o del dueño"
        description="Los cajeros no crean pedidos a proveedores. Pide a un administrador que te asigne el rol de bodega si lo necesitas."
      />
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Compras"
        title="Pedidos a proveedores"
        description="Del borrador a la recepción. Cada pedido se puede compartir como una factura visual por WhatsApp y recibir después por partes."
        actions={
          <Link href="/pedidos/nuevo" className={buttonClasses({ variant: "primary", size: "md" })}>
            <Plus className="h-4 w-4" aria-hidden />
            Nuevo pedido
          </Link>
        }
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/30" aria-hidden />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por número de pedido o proveedor…"
            aria-label="Buscar pedidos"
            className="h-12 w-full rounded-2xl border border-ink/[0.08] bg-white pl-11 pr-4 text-base text-slate-700 outline-none transition placeholder:text-ink/30 focus:border-forest-600 focus:ring-4 focus:ring-forest-700/10 sm:text-sm"
          />
        </div>
      </div>

      <div className="no-scrollbar -mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1">
        {FILTERS.map((option) => {
          const count = option.value === "ALL" ? orders?.length ?? 0 : counts.get(option.value) ?? 0;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => setFilter(option.value)}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
                filter === option.value
                  ? "border-forest-700 bg-forest-700 text-white"
                  : "border-ink/[0.07] bg-white text-ink/50 hover:text-ink",
              )}
            >
              {option.label}
              <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", filter === option.value ? "bg-white/15" : "bg-stone-100")}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {!orders ? (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-28 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" aria-hidden />}
          title={orders.length === 0 ? "Aún no tienes pedidos" : "No hay pedidos con esos filtros"}
          description={
            orders.length === 0
              ? "Crea un pedido con varios productos, envíalo por WhatsApp y registra la recepción cuando llegue."
              : "Prueba con otro estado o limpia la búsqueda."
          }
          action={
            orders.length === 0 ? (
              <Link href="/pedidos/nuevo" className={buttonClasses({ variant: "primary" })}>
                <Plus className="h-4 w-4" aria-hidden />
                Crear primer pedido
              </Link>
            ) : null
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((order) => (
            <Link
              key={order.id}
              href={`/pedidos/${order.id}`}
              className="group flex flex-col gap-4 rounded-3xl border border-ink/[0.06] bg-white p-4 shadow-card transition hover:-translate-y-0.5 hover:border-forest-700/20 hover:shadow-soft sm:flex-row sm:items-center sm:p-5"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-forest-50 text-forest-700">
                <Truck className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display text-xl font-semibold tracking-tight text-ink group-hover:text-forest-800">{order.number}</p>
                  <Badge tone={STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Badge>
                </div>
                <p className="mt-1 truncate text-sm font-medium text-ink/55">{order.supplierName}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink/40">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5" aria-hidden />
                    Creado {formatDate(order.createdAt)}
                  </span>
                  {order.expectedDate ? <span>Entrega {formatDate(order.expectedDate)}</span> : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center justify-between gap-5 sm:flex-col sm:items-end sm:justify-center sm:gap-1">
                <p className="font-display text-2xl font-semibold text-ink">{formatMoney(order.totalCents)}</p>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-forest-700">
                  Ver pedido
                  <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
