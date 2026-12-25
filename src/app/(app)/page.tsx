"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowRight,
  ArrowUpRight,
  Banknote,
  ClipboardList,
  Package,
  PackageCheck,
  Plus,
  ReceiptText,
  ScanBarcode,
  ScanLine,
  TrendingUp,
  TriangleAlert,
  Wallet,
  Wheat,
} from "lucide-react";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useAppStore } from "@/lib/app-store";
import { can } from "@/lib/domain/permissions";
import { getActiveCashSession, getExpectedCash } from "@/lib/domain/cash";
import { getDashboardData, type DashboardData } from "@/lib/domain/reports";
import { baseUnitLabel, ORDER_STATUS_LABELS, ROLE_LABELS } from "@/lib/domain/labels";
import { formatDate, formatMoney, formatPercent, formatQty, formatTime } from "@/lib/format";
import { isWhatsAppEnabled } from "@/lib/whatsapp/api";
import { WhatsAppUsageCard } from "@/components/whatsapp/whatsapp-usage-card";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard } from "@/components/ui/misc";

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="h-24 animate-pulse rounded-3xl bg-white/70" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="h-32 animate-pulse rounded-3xl bg-white/70" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.5fr_0.9fr]">
        <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
        <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
      </div>
    </div>
  );
}

function CashCard({ canManage }: { canManage: boolean }) {
  const session = useLiveQuery(() => getActiveCashSession(), []);
  const expected = useLiveQuery(
    async () => (session ? getExpectedCash(session.id) : null),
    [session?.id],
  );

  if (session === undefined) return <div className="h-40 animate-pulse rounded-3xl bg-white/70" />;

  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-3 p-5 pb-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-forest-700/65">Caja</p>
          <h2 className="mt-1 font-display text-xl font-semibold text-ink">
            {session ? "Turno abierto" : "Caja cerrada"}
          </h2>
        </div>
        <span
          className={cn(
            "flex h-10 w-10 items-center justify-center rounded-2xl",
            session ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-ink/40",
          )}
        >
          <Wallet className="h-5 w-5" aria-hidden />
        </span>
      </div>
      {session ? (
        <div className="px-5 pb-5">
          <p className="text-sm text-ink/55">
            <span className="font-semibold text-ink">{session.number}</span> · abierta {formatTime(session.openedAt)}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-stone-50 px-3 py-2.5">
              <p className="text-[11px] font-semibold text-ink/40">Base inicial</p>
              <p className="mt-0.5 text-sm font-bold text-ink">{formatMoney(session.openingFloatCents)}</p>
            </div>
            <div className="rounded-2xl bg-forest-50 px-3 py-2.5">
              <p className="text-[11px] font-semibold text-forest-700/65">Efectivo esperado</p>
              <p className="mt-0.5 text-sm font-bold text-forest-900">
                {expected === undefined || expected === null ? "—" : formatMoney(expected)}
              </p>
            </div>
          </div>
          <Link
            href="/caja"
            className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-2xl bg-forest-700 px-4 text-sm font-semibold text-white transition hover:bg-forest-800"
          >
            Ir a caja
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      ) : (
        <div className="px-5 pb-5">
          <p className="text-sm leading-relaxed text-ink/55">
            Abre un turno para empezar a cobrar. Las ventas sin internet quedan en la cola local y se sincronizan después.
          </p>
          {canManage ? (
            <Link
              href="/caja"
              className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-2xl bg-amber-400 px-4 text-sm font-semibold text-ink transition hover:bg-amber-300"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Abrir caja
            </Link>
          ) : null}
        </div>
      )}
    </Card>
  );
}

function SalesChart({ series }: { series: DashboardData["series"] }) {
  const max = Math.max(1, ...series.map((point) => point.revenueCents));
  return (
    <div className="mt-6 px-5 pb-5 sm:px-6 sm:pb-6">
      <div className="flex h-48 items-end gap-2 sm:gap-3">
        {series.map((point, index) => {
          const height = Math.max(3, (point.revenueCents / max) * 100);
          const isToday = index === series.length - 1;
          return (
            <div key={point.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
              <div className="flex w-full flex-1 items-end justify-center">
                <div
                  className={cn(
                    "animate-bar w-full max-w-[42px] rounded-t-xl transition-all",
                    isToday ? "bg-amber-400" : "bg-forest-700/80",
                    point.revenueCents === 0 && "opacity-25",
                  )}
                  style={{ height: `${height}%` }}
                  title={`${point.label}: ${formatMoney(point.revenueCents)} · ${point.salesCount} venta(s)`}
                />
              </div>
              <span className={cn("max-w-full truncate text-[10px] font-semibold capitalize", isToday ? "text-ink" : "text-ink/40")}>
                {point.label}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-ink/[0.06] pt-4 text-xs text-ink/45">
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-forest-700/80" /> Días anteriores
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Hoy
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5">
          <TrendingUp className="h-3.5 w-3.5" aria-hidden />
          Ingresos netos por día
        </span>
      </div>
    </div>
  );
}

function KindSummary({ data }: { data: DashboardData }) {
  const kinds = [
    { key: "SACK" as const, label: "Bultos cerrados", icon: Package, tone: "bg-forest-50 text-forest-700" },
    { key: "BULK" as const, label: "A granel", icon: Wheat, tone: "bg-amber-50 text-amber-700" },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {kinds.map((kind) => {
        const block = data.today.byKind[kind.key];
        const Icon = kind.icon;
        return (
          <div key={kind.key} className="rounded-3xl border border-ink/[0.06] bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-ink/40">{kind.label}</p>
              <span className={cn("flex h-8 w-8 items-center justify-center rounded-xl", kind.tone)}>
                <Icon className="h-4 w-4" aria-hidden />
              </span>
            </div>
            <p className="mt-3 font-display text-2xl font-semibold leading-none tracking-tight text-ink">
              {formatMoney(block.revenueCents)}
            </p>
            <p className="mt-2 text-xs text-ink/45">
              Utilidad {formatMoney(block.profitCents)} · margen {formatPercent(block.marginPercent)}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const business = useAppStore((state) => state.business);
  const role = user?.role ?? "CASHIER";
  const data = useLiveQuery(() => getDashboardData(), []);
  const canProfit = can(role, "reports.profit");
  const canFinance = can(role, "reports.finance");
  const canSell = can(role, "pos.sell");
  const canReceive = can(role, "receipts.manage");
  const canOrder = can(role, "orders.manage");
  const canManageCash = can(role, "cash.manage");
  const whatsappEnabled = isWhatsAppEnabled();
  const firstName = (user?.name ?? "equipo").split(" ")[0];

  if (!data) return <DashboardSkeleton />;

  const ticketAverage = data.todaySalesCount > 0 ? data.today.totals.revenueCents / data.todaySalesCount : 0;
  const pendingReceipts = data.openOrders.filter(
    (order) => order.status === "SENT" || order.status === "PARTIALLY_RECEIVED",
  ).length;
  const alertCount = data.lowStock.length;

  const actions = [
    canSell && { href: "/pos", label: "Nueva venta", icon: ScanBarcode, primary: true },
    canReceive && { href: "/recepcion", label: "Recibir pedido", icon: PackageCheck },
    canOrder && { href: "/pedidos/nuevo", label: "Nuevo pedido", icon: ClipboardList },
    canReceive && { href: "/ocr", label: "Factura OCR", icon: ScanLine },
    canManageCash && { href: "/caja", label: "Caja", icon: Wallet },
    canFinance && { href: "/reportes", label: "Reportes", icon: ReceiptText },
  ].filter(Boolean) as Array<{ href: string; label: string; icon: typeof ScanBarcode; primary?: boolean }>;

  return (
    <div>
      <PageHeader
        eyebrow={`${ROLE_LABELS[role]} · ${business.name}`}
        title={`Hola, ${firstName}.`}
        description={
          canProfit
            ? "Este es el pulso de tu tienda hoy: ventas, utilidad, caja y lo que necesita atención."
            : "Este es el resumen de la operación de hoy en tu tienda."
        }
        actions={
          canSell ? (
            <Link href="/pos" className={buttonClasses({ variant: "amber", size: "lg" })}>
              <ScanBarcode className="h-5 w-5" aria-hidden />
              Vender ahora
            </Link>
          ) : canReceive ? (
            <Link href="/recepcion" className={buttonClasses({ variant: "primary", size: "lg" })}>
              <PackageCheck className="h-5 w-5" aria-hidden />
              Recibir mercancía
            </Link>
          ) : null
        }
      />

      {actions.length > 0 ? (
        <div className="no-scrollbar -mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.href + action.label}
                href={action.href}
                className={cn(
                  "inline-flex h-12 shrink-0 items-center gap-2 rounded-2xl px-4 text-sm font-semibold transition",
                  action.primary
                    ? "bg-forest-700 text-white shadow-[0_12px_24px_-16px_rgba(15,92,74,0.9)] hover:bg-forest-800"
                    : "border border-ink/[0.07] bg-white text-ink/65 shadow-sm hover:bg-stone-50 hover:text-ink",
                )}
              >
                <Icon className={cn("h-4 w-4", action.primary ? "text-amber-200" : "text-forest-700")} aria-hidden />
                {action.label}
              </Link>
            );
          })}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Ventas de hoy"
          value={formatMoney(data.today.totals.revenueCents)}
          hint={`${data.todaySalesCount} venta${data.todaySalesCount === 1 ? "" : "s"} registrada${data.todaySalesCount === 1 ? "" : "s"}`}
          icon={<Banknote className="h-4 w-4" aria-hidden />}
          tone="forest"
        />
        {canProfit ? (
          <StatCard
            label="Utilidad bruta de hoy"
            value={formatMoney(data.today.totals.profitCents)}
            hint={`Margen ${formatPercent(data.today.totals.marginPercent)} sobre ventas`}
            icon={<TrendingUp className="h-4 w-4" aria-hidden />}
            tone="amber"
          />
        ) : (
          <StatCard
            label="Ticket promedio"
            value={formatMoney(ticketAverage)}
            hint="Ingresos netos ÷ ventas de hoy"
            icon={<TrendingUp className="h-4 w-4" aria-hidden />}
            tone="amber"
          />
        )}
        {canProfit ? (
          <StatCard
            label="Ticket promedio"
            value={formatMoney(ticketAverage)}
            hint="Ingresos netos ÷ ventas de hoy"
            icon={<TrendingUp className="h-4 w-4" aria-hidden />}
            tone="blue"
          />
        ) : (
          <StatCard
            label="Stock por reponer"
            value={formatQty(alertCount, 0)}
            hint="Productos en o bajo el mínimo"
            icon={<TriangleAlert className="h-4 w-4" aria-hidden />}
            tone="red"
            href="/inventario"
          />
        )}
        {canFinance ? (
          <StatCard
            label="Por cobrar"
            value={formatMoney(data.receivablesCents)}
            hint="Ventas a crédito de clientes"
            icon={<ReceiptText className="h-4 w-4" aria-hidden />}
            tone="blue"
            href="/reportes"
          />
        ) : (
          <StatCard
            label="Pedidos por recibir"
            value={formatQty(pendingReceipts, 0)}
            hint={`${data.openOrders.length} pedido(s) abiertos en total`}
            icon={<PackageCheck className="h-4 w-4" aria-hidden />}
            tone="forest"
          />
        )}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.55fr_0.85fr]">
        <div className="space-y-6">
          {role !== "WAREHOUSE" ? (
            <Card>
              <CardHeader
                title="Ventas de los últimos 7 días"
                description="Ingresos netos después de descuentos. Los datos se leen de este dispositivo."
                action={
                  <span className="hidden items-center gap-1.5 rounded-full bg-stone-100 px-3 py-1.5 text-[11px] font-semibold text-ink/50 sm:inline-flex">
                    <span className="h-1.5 w-1.5 rounded-full bg-forest-600" />
                    Actualizado en vivo
                  </span>
                }
              />
              <SalesChart series={data.series} />
            </Card>
          ) : null}

          {canProfit ? (
            <Card>
              <CardHeader
                title="Hoy por tipo de venta"
                description="El margen real separa el bulto cerrado del producto a granel. Así sabes cuál te deja más."
              />
              <div className="p-5 pt-4 sm:p-6 sm:pt-4">
                <KindSummary data={data} />
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-stone-50 px-4 py-3">
                  <p className="text-xs leading-relaxed text-ink/50">
                    La utilidad usa el costo promedio ponderado en kg y el peso real de cada bulto vendido.
                  </p>
                  <Link href="/reportes" className="inline-flex items-center gap-1 text-xs font-bold text-forest-700 hover:underline">
                    Ver reportes
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Stock bajo mínimo"
              description="Revisa estos productos antes de que se terminen en mostrador."
              action={
                <Link href="/inventario" className="inline-flex items-center gap-1 text-xs font-bold text-forest-700 hover:underline">
                  Ver inventario
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              }
            />
            <div className="p-5 pt-3 sm:p-6 sm:pt-3">
              {data.lowStock.length === 0 ? (
                <EmptyState
                  className="border-0 bg-stone-50/70 py-8"
                  icon={<Package className="h-6 w-6" aria-hidden />}
                  title="Todo por encima del mínimo"
                  description="No hay productos activos en o bajo su stock mínimo."
                />
              ) : (
                <div className="divide-y divide-ink/[0.05]">
                  {data.lowStock.slice(0, 6).map((product) => {
                    const total = product.stockClosedBase + product.stockBulkBase;
                    const percent = product.minStockBase > 0 ? Math.min(100, (total / product.minStockBase) * 100) : 0;
                    return (
                      <Link
                        key={product.id}
                        href={`/inventario/${product.id}`}
                        className="group flex items-center gap-4 py-3 first:pt-0 last:pb-0"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-danger">
                          <Package className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-ink group-hover:text-forest-700">{product.name}</span>
                            <span className="shrink-0 text-xs font-semibold text-danger">
                              {formatQty(total)} {baseUnitLabel(product.baseUnit)}
                            </span>
                          </span>
                          <span className="mt-1.5 flex items-center gap-2">
                            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100">
                              <span className="block h-full rounded-full bg-danger/70" style={{ width: `${percent}%` }} />
                            </span>
                            <span className="text-[10px] font-medium text-ink/35">mín. {formatQty(product.minStockBase)} {baseUnitLabel(product.baseUnit)}</span>
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          {canManageCash ? <CashCard canManage={canManageCash} /> : null}
          {whatsappEnabled ? <WhatsAppUsageCard /> : null}

          {canProfit ? (
            <Card>
              <CardHeader
                title="Por pagar a proveedores"
                description={
                  data.payables.invoiceCount === 0
                    ? "No tienes facturas pendientes."
                    : `${data.payables.invoiceCount} factura(s) con saldo${data.payables.overdueCount > 0 ? ` · ${data.payables.overdueCount} vencida(s)` : ""}`
                }
              />
              <div className="px-5 pb-5 sm:px-6 sm:pb-6">
                <p className="font-display text-3xl font-semibold leading-none tracking-tight text-ink">
                  {formatMoney(data.payables.totalCents)}
                </p>
                <Link
                  href="/reportes"
                  className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-forest-700 hover:underline"
                >
                  Ver cartera y registrar pagos
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              </div>
            </Card>
          ) : null}

          {canOrder || canSell ? (
            <Card>
              <CardHeader
                title="Pedidos abiertos"
                description="Lo que falta por recibir de tus proveedores."
                action={
                  canOrder ? (
                    <Link
                      href="/pedidos/nuevo"
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-forest-700 px-3.5 text-xs font-semibold text-white transition hover:bg-forest-800"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                      Nuevo
                    </Link>
                  ) : null
                }
              />
              <div className="p-5 pt-3 sm:p-6 sm:pt-3">
                {data.openOrders.length === 0 ? (
                  <p className="rounded-2xl bg-stone-50 px-4 py-5 text-center text-sm text-ink/45">
                    No hay pedidos abiertos.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.openOrders.slice(0, 4).map((order) => (
                      <Link
                        key={order.id}
                        href={`/pedidos/${order.id}`}
                        className="flex items-center gap-3 rounded-2xl border border-ink/[0.05] px-3.5 py-3 transition hover:border-forest-700/15 hover:bg-forest-50/40"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
                          <ClipboardList className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-bold text-ink">{order.number}</span>
                            <Badge
                              tone={
                                order.status === "PARTIALLY_RECEIVED"
                                  ? "warning"
                                  : order.status === "DRAFT"
                                    ? "neutral"
                                    : "info"
                              }
                            >
                              {ORDER_STATUS_LABELS[order.status]}
                            </Badge>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-ink/45">
                            {order.supplierName}
                            {order.expectedDate ? ` · llega ${formatDate(order.expectedDate)}` : ""}
                          </span>
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          ) : null}

          <div className="rounded-3xl border border-amber-200/70 bg-amber-50/70 p-5">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-amber-800/70">Tip de bodega</p>
            <p className="mt-2 text-sm leading-relaxed text-ink/65">
              Si el proveedor entrega un bulto con peso real distinto al nominal, regístralo en la recepción. El costo
              por kilo y el kardex se recalculan con el peso verdadero.
            </p>
            {canReceive ? (
              <Link href="/recepcion" className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 hover:underline">
                Ir a recepción
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
