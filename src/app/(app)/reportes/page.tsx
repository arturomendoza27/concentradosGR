"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CircleDollarSign,
  Download,
  MessageCircle,
  Package,
  ReceiptText,
  Scale,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { useAppStore } from "@/lib/app-store";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { can } from "@/lib/domain/permissions";
import {
  baseUnitLabel,
  INVOICE_STATUS_LABELS,
  PAYMENT_LABELS,
} from "@/lib/domain/labels";
import {
  getInventoryValuation,
  getOpenings,
  getPayables,
  getProfitReport,
  getReceivables,
  getSalesRangeData,
  getShrinkage,
  type MoneyTotals,
  type PayableRow,
} from "@/lib/domain/reports";
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQty, downloadCsv } from "@/lib/format";
import { openWhatsApp } from "@/lib/print/share";
import { isWhatsAppEnabled } from "@/lib/whatsapp/api";
import { SendWhatsAppButton } from "@/components/whatsapp/send-whatsapp-button";
import { cn } from "@/lib/utils";
import type { PaymentMethod, Role, SupplierInvoice } from "@/lib/domain/types";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard } from "@/components/ui/misc";
import { SupplierPaymentModal } from "@/components/reports/supplier-payment-modal";
import { PermissionDenied } from "@/components/auth/permission-denied";

type TabId = "profit" | "sales" | "inventory" | "receivables" | "payables" | "audit";
type Preset = "today" | "7d" | "month" | "custom";

const TABS: Array<{ id: TabId; label: string; roles: Role[] }> = [
  { id: "profit", label: "Utilidad", roles: ["ADMIN"] },
  { id: "sales", label: "Ventas", roles: ["ADMIN", "CASHIER"] },
  { id: "inventory", label: "Inventario", roles: ["ADMIN", "WAREHOUSE"] },
  { id: "receivables", label: "Por cobrar", roles: ["ADMIN", "CASHIER"] },
  { id: "payables", label: "Por pagar", roles: ["ADMIN"] },
  { id: "audit", label: "Auditoría", roles: ["ADMIN", "WAREHOUSE"] },
];

function daysAgo(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function nextDay(date: Date): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + 1);
  return copy;
}

function buildRange(preset: Preset, customFrom: string, customTo: string): { from: Date; to: Date } {
  const now = new Date();
  if (preset === "today") {
    const from = startOfDay(now);
    return { from, to: nextDay(from) };
  }
  if (preset === "7d") {
    const from = startOfDay(daysAgo(6));
    return { from, to: nextDay(startOfDay(now)) };
  }
  if (preset === "month") {
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from, to: nextDay(startOfDay(now)) };
  }
  let fromDate = customFrom ? new Date(`${customFrom}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
  let toDate = customTo ? new Date(`${customTo}T00:00:00`) : startOfDay(now);
  if (Number.isNaN(fromDate.getTime())) fromDate = startOfDay(now);
  if (Number.isNaN(toDate.getTime())) toDate = startOfDay(now);
  if (fromDate.getTime() > toDate.getTime()) {
    const swap = fromDate;
    fromDate = toDate;
    toDate = swap;
  }
  return { from: startOfDay(fromDate), to: nextDay(startOfDay(toDate)) };
}

function csvDate(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

function moneyCsv(cents: number): string {
  return (cents / 100).toFixed(2);
}

function MetricCard({ title, totals }: { title: string; totals: MoneyTotals }) {
  return (
    <div className="rounded-3xl border border-ink/[0.06] bg-white p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-bold text-ink/60">{title}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
          <TrendingUp className="h-4 w-4" aria-hidden />
        </span>
      </div>
      <p className="mt-3 font-display text-3xl font-semibold leading-none tracking-tight text-ink">{formatMoney(totals.profitCents)}</p>
      <p className="mt-2 text-xs text-ink/45">Utilidad · margen {formatPercent(totals.marginPercent)}</p>
      <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-2xl bg-stone-50 px-3 py-2">
          <p className="text-ink/35">Ingresos</p>
          <p className="mt-0.5 font-semibold text-ink/70">{formatMoney(totals.revenueCents)}</p>
        </div>
        <div className="rounded-2xl bg-stone-50 px-3 py-2">
          <p className="text-ink/35">Costo</p>
          <p className="mt-0.5 font-semibold text-ink/70">{formatMoney(totals.costCents)}</p>
        </div>
      </div>
    </div>
  );
}

function ReportsView() {
  const user = useAuthStore((state) => state.user);
  const actor = useActor();
  const business = useAppStore((state) => state.business);
  const role = user?.role ?? "CASHIER";
  const whatsappEnabled = isWhatsAppEnabled();
  const allowedTabs = useMemo(() => TABS.filter((tab) => tab.roles.includes(role)), [role]);
  const [tab, setTab] = useState<TabId>(allowedTabs[0]?.id ?? "sales");
  const [preset, setPreset] = useState<Preset>("month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [paymentInvoice, setPaymentInvoice] = useState<SupplierInvoice | null>(null);

  const activeTab = allowedTabs.find((item) => item.id === tab)?.id ?? allowedTabs[0]?.id ?? "sales";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let requested = params.get("tab");
    if (requested === "cartera") requested = role === "ADMIN" ? "payables" : "receivables";
    const allowedIds = TABS.filter((item) => item.roles.includes(role)).map((item) => item.id);
    if (requested && allowedIds.includes(requested as TabId)) {
      setTab(requested as TabId);
    }
  }, [role]);

  useEffect(() => {
    if (!customFrom) {
      const now = new Date();
      setCustomFrom(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`);
    }
    if (!customTo) {
      const now = new Date();
      setCustomTo(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`);
    }
    // Only initialize once; later edits are controlled by the user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const range = useMemo(() => buildRange(preset, customFrom, customTo), [preset, customFrom, customTo]);
  const fromIso = range.from.toISOString();
  const toIso = range.to.toISOString();
  const rangeLabel = `${formatDate(range.from)} – ${formatDate(new Date(range.to.getTime() - 86_400_000))}`;

  const profit = useLiveQuery(() => getProfitReport(range.from, range.to), [fromIso, toIso]);
  const salesData = useLiveQuery(() => getSalesRangeData(range.from, range.to), [fromIso, toIso]);
  const valuation = useLiveQuery(() => getInventoryValuation(), []);
  const payables = useLiveQuery(() => getPayables(), []);
  const receivables = useLiveQuery(() => getReceivables(), []);
  const openings = useLiveQuery(() => getOpenings(120), []);
  const shrinkage = useLiveQuery(() => getShrinkage(120), []);
  const products = useLiveQuery(() => db.products.toArray(), []);
  const supplierList = useLiveQuery(() => db.suppliers.toArray(), []);
  const productNames = useMemo(() => new Map((products ?? []).map((product) => [product.id, product.name])), [products]);
  const supplierPhones = useMemo(
    () => new Map((supplierList ?? []).map((supplier) => [supplier.id, supplier.phone ?? null])),
    [supplierList],
  );

  const canExport =
    (activeTab === "profit" && Boolean(profit)) ||
    (activeTab === "sales" && Boolean(salesData)) ||
    (activeTab === "inventory" && Boolean(valuation)) ||
    (activeTab === "receivables" && Boolean(receivables)) ||
    (activeTab === "payables" && Boolean(payables)) ||
    (activeTab === "audit" && Boolean(openings));

  const selectTab = (next: TabId) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url);
  };

  const handleExport = () => {
    const suffix = `${csvDate(range.from)}-${csvDate(new Date(range.to.getTime() - 86_400_000))}`;
    if (activeTab === "profit" && profit) {
      const rows: Array<Array<string | number | null>> = [
        ["Producto", "Ingresos bulto", "Costo bulto", "Utilidad bulto", "Margen bulto %", "Ingresos granel", "Costo granel", "Utilidad granel", "Margen granel %", "Ingresos total", "Utilidad total", "Margen total %"],
        ...profit.rows.map((row) => [
          row.productName,
          moneyCsv(row.sack.revenueCents),
          moneyCsv(row.sack.costCents),
          moneyCsv(row.sack.profitCents),
          row.sack.marginPercent?.toFixed(2) ?? "",
          moneyCsv(row.bulk.revenueCents),
          moneyCsv(row.bulk.costCents),
          moneyCsv(row.bulk.profitCents),
          row.bulk.marginPercent?.toFixed(2) ?? "",
          moneyCsv(row.total.revenueCents),
          moneyCsv(row.total.profitCents),
          row.total.marginPercent?.toFixed(2) ?? "",
        ]),
      ];
      downloadCsv(`utilidad-por-presentacion-${suffix}.csv`, rows);
      return;
    }
    if (activeTab === "sales" && salesData) {
      const itemCounts = new Map<string, number>();
      for (const item of salesData.items) itemCounts.set(item.saleId, (itemCounts.get(item.saleId) ?? 0) + 1);
      const paymentText = new Map<string, string>();
      for (const payment of salesData.payments) {
        const previous = paymentText.get(payment.saleId);
        const label = PAYMENT_LABELS[payment.method];
        paymentText.set(payment.saleId, previous ? `${previous} + ${label}` : label);
      }
      const rows: Array<Array<string | number | null>> = [
        ["Comprobante", "Fecha", "Cliente", "Teléfono", "Ítems", "Medios de pago", "Estado", "Subtotal", "Descuento", "Total", "Pagado", "Crédito"],
        ...salesData.sales.map((sale) => [
          sale.number,
          formatDateTime(sale.createdAt),
          sale.customerName ?? "",
          sale.customerPhone ?? "",
          itemCounts.get(sale.id) ?? 0,
          paymentText.get(sale.id) ?? "",
          sale.paymentStatus === "CREDIT" ? "Crédito" : "Pagado",
          moneyCsv(sale.subtotalCents),
          moneyCsv(sale.discountCents),
          moneyCsv(sale.totalCents),
          moneyCsv(sale.paidCents),
          moneyCsv(sale.creditCents),
        ]),
      ];
      downloadCsv(`ventas-${suffix}.csv`, rows);
      return;
    }
    if (activeTab === "inventory" && valuation) {
      const rows: Array<Array<string | number | null>> = [
        ["Producto", "SKU", "Unidad base", "Bultos cerrados", "Peso en bultos", "Granel", "Total base", "Costo promedio por base", "Valor inventario"],
        ...valuation.rows.map((row) => [
          row.product.name,
          row.product.sku,
          row.product.baseUnit,
          row.sacksClosed,
          row.closedWeightBase,
          row.bulkBase,
          row.totalBase,
          moneyCsv(row.avgCostBaseCents),
          moneyCsv(row.valueCents),
        ]),
      ];
      downloadCsv(`inventario-valorizado-${csvDate(new Date())}.csv`, rows);
      return;
    }
    if (activeTab === "receivables" && receivables) {
      const rows: Array<Array<string | number | null>> = [
        ["Cliente", "Teléfono", "Comprobante", "Fecha", "Total", "Saldo a crédito"],
        ...receivables.rows.map((sale) => [
          sale.customerName ?? "",
          sale.customerPhone ?? "",
          sale.number,
          formatDateTime(sale.createdAt),
          moneyCsv(sale.totalCents),
          moneyCsv(sale.balanceCents),
        ]),
      ];
      downloadCsv(`cuentas-por-cobrar-${csvDate(new Date())}.csv`, rows);
      return;
    }
    if (activeTab === "payables" && payables) {
      const rows: Array<Array<string | number | null>> = [
        ["Proveedor", "Factura", "Fecha factura", "Vencimiento", "Total", "Pagado", "Saldo", "Estado"],
        ...payables.rows.map((invoice) => [
          invoice.supplierName,
          invoice.number,
          formatDate(invoice.invoiceDate),
          invoice.dueDate ? formatDate(invoice.dueDate) : "",
          moneyCsv(invoice.totalCents),
          moneyCsv(invoice.paidCents),
          moneyCsv(invoice.balanceCents),
          INVOICE_STATUS_LABELS[invoice.status],
        ]),
      ];
      downloadCsv(`cuentas-por-pagar-${csvDate(new Date())}.csv`, rows);
      return;
    }
    if (activeTab === "audit" && openings) {
      const rows: Array<Array<string | number | null>> = [
        ["Fecha", "Producto", "Bultos abiertos", "Peso liberado a granel", "Usuario", "Motivo"],
        ...openings.map((movement) => [
          formatDateTime(movement.createdAt),
          productNames.get(movement.productId) ?? movement.productId,
          Math.abs(movement.sacksDelta),
          movement.bulkDelta,
          movement.userName,
          movement.notes ?? "",
        ]),
      ];
      downloadCsv(`aperturas-de-bulto-${csvDate(new Date())}.csv`, rows);
    }
  };

  const activeAllowed = allowedTabs.some((item) => item.id === activeTab);
  if (!activeAllowed) return <PermissionDenied />;

  return (
    <div>
      <PageHeader
        eyebrow="Análisis"
        title="Reportes"
        description="Utilidad separada por bultos y granel, ventas, inventario valorizado, cartera y auditoría. Todo calculado con el kardex y los pesos reales."
        actions={
          <button
            type="button"
            disabled={!canExport}
            onClick={handleExport}
            className={buttonClasses({ variant: "secondary", size: "md" })}
          >
            <Download className="h-4 w-4" aria-hidden />
            Exportar CSV
          </button>
        }
      />

      <div className="no-scrollbar -mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
        {allowedTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => selectTab(item.id)}
            className={cn(
              "inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-sm font-bold transition",
              activeTab === item.id
                ? "border-forest-700 bg-forest-700 text-white"
                : "border-ink/[0.07] bg-white text-ink/50 hover:text-ink",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {(activeTab === "profit" || activeTab === "sales") ? (
        <div className="mb-5 flex flex-col gap-3 rounded-3xl border border-ink/[0.06] bg-white p-4 shadow-card lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {([
              { value: "today", label: "Hoy" },
              { value: "7d", label: "7 días" },
              { value: "month", label: "Este mes" },
              { value: "custom", label: "Personalizado" },
            ] as const).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setPreset(option.value)}
                className={cn(
                  "h-11 rounded-xl px-3.5 text-xs font-bold transition",
                  preset === option.value ? "bg-forest-700 text-white" : "bg-stone-100 text-ink/50 hover:text-ink",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink/40">
            {preset === "custom" ? (
              <>
                <input
                  type="date"
                  aria-label="Desde"
                  value={customFrom}
                  onChange={(event) => setCustomFrom(event.target.value)}
                  className="h-10 rounded-xl border border-ink/10 bg-white px-3 text-xs text-ink outline-none focus:border-forest-600"
                />
                <span>a</span>
                <input
                  type="date"
                  aria-label="Hasta"
                  value={customTo}
                  onChange={(event) => setCustomTo(event.target.value)}
                  className="h-10 rounded-xl border border-ink/10 bg-white px-3 text-xs text-ink outline-none focus:border-forest-600"
                />
              </>
            ) : null}
            <span className="rounded-full bg-stone-100 px-3 py-2 font-semibold text-ink/50">{rangeLabel}</span>
          </div>
        </div>
      ) : null}

      {activeTab === "profit" ? (
        !profit ? (
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Ventas netas" value={formatMoney(profit.totals.revenueCents)} hint={`${rangeLabel}`} icon={<ReceiptText className="h-4 w-4" aria-hidden />} tone="forest" />
              <StatCard label="Costo de ventas" value={formatMoney(profit.totals.costCents)} hint="Costo promedio ponderado en kg" icon={<Package className="h-4 w-4" aria-hidden />} tone="neutral" />
              <StatCard label="Utilidad bruta" value={formatMoney(profit.totals.profitCents)} hint="Ingresos netos − costo de ventas" icon={<TrendingUp className="h-4 w-4" aria-hidden />} tone="amber" />
              <StatCard label="Margen bruto" value={formatPercent(profit.totals.marginPercent)} hint="Utilidad ÷ ventas netas" icon={<Scale className="h-4 w-4" aria-hidden />} tone="blue" />
            </div>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <MetricCard title="Bultos cerrados" totals={profit.byKind.SACK} />
              <MetricCard title="Venta a granel" totals={profit.byKind.BULK} />
            </div>

            <Card className="mt-6">
              <CardHeader
                title="Utilidad por producto y presentación"
                description="El ingreso de cada línea ya descuenta los descuentos aplicados en el ticket. La utilidad usa el costo promedio del kardex."
              />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {profit.rows.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<ReceiptText className="h-6 w-6" aria-hidden />} title="Sin ventas en este período" description="Cambia el rango de fechas o registra ventas en el POS." />
                ) : (
                  <table className="w-full min-w-[1080px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Producto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Ingresos bulto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Utilidad bulto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Margen bulto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Ingresos granel</th>
                        <th className="px-3 py-2.5 text-right font-bold">Utilidad granel</th>
                        <th className="px-3 py-2.5 text-right font-bold">Margen granel</th>
                        <th className="px-3 py-2.5 text-right font-bold">Ingresos total</th>
                        <th className="px-3 py-2.5 text-right font-bold">Utilidad total</th>
                        <th className="py-2.5 pl-3 text-right font-bold">Margen total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profit.rows.map((row) => (
                        <tr key={row.productId} className="border-b border-ink/[0.04] last:border-0">
                          <td className="py-3 pr-3 font-semibold text-ink">{row.productName}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatMoney(row.sack.revenueCents)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-forest-800">{formatMoney(row.sack.profitCents)}</td>
                          <td className="px-3 py-3 text-right text-ink/45">{formatPercent(row.sack.marginPercent)}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatMoney(row.bulk.revenueCents)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-amber-800">{formatMoney(row.bulk.profitCents)}</td>
                          <td className="px-3 py-3 text-right text-ink/45">{formatPercent(row.bulk.marginPercent)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-ink">{formatMoney(row.total.revenueCents)}</td>
                          <td className="px-3 py-3 text-right font-bold text-ink">{formatMoney(row.total.profitCents)}</td>
                          <td className="py-3 pl-3 text-right text-ink/45">{formatPercent(row.total.marginPercent)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
          </>
        )
      ) : null}

      {activeTab === "sales" ? (
        !salesData ? (
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Ventas realizadas" value={formatQty(salesData.sales.length, 0)} hint={rangeLabel} icon={<ReceiptText className="h-4 w-4" aria-hidden />} tone="forest" />
              <StatCard label="Ingresos netos" value={formatMoney(salesData.sales.reduce((sum, sale) => sum + sale.totalCents, 0))} hint="Después de descuentos" icon={<CircleDollarSign className="h-4 w-4" aria-hidden />} tone="blue" />
              <StatCard
                label="Ticket promedio"
                value={formatMoney(salesData.sales.length ? salesData.sales.reduce((sum, sale) => sum + sale.totalCents, 0) / salesData.sales.length : 0)}
                hint="Ingresos ÷ número de ventas"
                icon={<TrendingUp className="h-4 w-4" aria-hidden />}
                tone="amber"
              />
              <StatCard label="Crédito otorgado" value={formatMoney(salesData.sales.reduce((sum, sale) => sum + sale.creditCents, 0))} hint="Cuentas por cobrar generadas" icon={<ReceiptText className="h-4 w-4" aria-hidden />} tone="red" />
            </div>

            <Card className="mt-6">
              <CardHeader title="Ventas del período" description="Comprobantes guardados en este dispositivo, con sus medios de pago y estado." />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {salesData.sales.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<ReceiptText className="h-6 w-6" aria-hidden />} title="Sin ventas en este período" description="Prueba con otro rango de fechas." />
                ) : (
                  <table className="w-full min-w-[860px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Comprobante</th>
                        <th className="px-3 py-2.5 font-bold">Fecha</th>
                        <th className="px-3 py-2.5 font-bold">Cliente</th>
                        <th className="px-3 py-2.5 font-bold">Medios de pago</th>
                        <th className="px-3 py-2.5 text-right font-bold">Total</th>
                        <th className="py-2.5 pl-3 text-right font-bold">Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {salesData.sales.map((sale) => {
                        const methods = new Set<PaymentMethod>();
                        for (const payment of salesData.payments) if (payment.saleId === sale.id) methods.add(payment.method);
                        const itemCount = salesData.items.filter((item) => item.saleId === sale.id).length;
                        return (
                          <tr key={sale.id} className="border-b border-ink/[0.04] last:border-0">
                            <td className="py-3 pr-3">
                              <p className="font-semibold text-ink">{sale.number}</p>
                              <p className="mt-0.5 text-[11px] text-ink/35">{itemCount} línea(s)</p>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-xs text-ink/50">{formatDateTime(sale.createdAt)}</td>
                            <td className="px-3 py-3">
                              <p className="text-ink/65">{sale.customerName ?? "Consumidor final"}</p>
                              {sale.customerPhone ? <p className="mt-0.5 text-[11px] text-ink/35">{sale.customerPhone}</p> : null}
                            </td>
                            <td className="px-3 py-3 text-xs text-ink/50">
                              {Array.from(methods).map((method) => PAYMENT_LABELS[method]).join(" + ")}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-semibold text-ink">{formatMoney(sale.totalCents)}</td>
                            <td className="py-3 pl-3 text-right">
                              <Badge tone={sale.paymentStatus === "CREDIT" ? "warning" : "success"}>
                                {sale.paymentStatus === "CREDIT" ? "Crédito" : "Pagado"}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
          </>
        )
      ) : null}

      {activeTab === "inventory" ? (
        !valuation ? (
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Inventario valorizado" value={formatMoney(valuation.totalValueCents)} hint="Stock total × costo promedio" icon={<CircleDollarSign className="h-4 w-4" aria-hidden />} tone="forest" />
              <StatCard label="Unidades base" value={formatQty(valuation.totalBase)} hint="Bultos cerrados + granel" icon={<Scale className="h-4 w-4" aria-hidden />} tone="blue" />
              <StatCard label="Bultos cerrados" value={formatQty(valuation.totalSacksClosed, 0)} hint="Físicamente intactos" icon={<Package className="h-4 w-4" aria-hidden />} tone="amber" />
              <StatCard label="Granel total" value={formatQty(valuation.rows.reduce((sum, row) => sum + row.bulkBase, 0))} hint="Disponible para venta por peso" icon={<Scale className="h-4 w-4" aria-hidden />} tone="neutral" />
            </div>
            <Card className="mt-6">
              <CardHeader title="Inventario valorizado" description="El valor usa el costo promedio ponderado de cada producto y el peso real de los bultos cerrados." />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {valuation.rows.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<Package className="h-6 w-6" aria-hidden />} title="Sin productos activos" />
                ) : (
                  <table className="w-full min-w-[860px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Producto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Bultos</th>
                        <th className="px-3 py-2.5 text-right font-bold">Peso en bultos</th>
                        <th className="px-3 py-2.5 text-right font-bold">Granel</th>
                        <th className="px-3 py-2.5 text-right font-bold">Total base</th>
                        <th className="px-3 py-2.5 text-right font-bold">Costo promedio</th>
                        <th className="py-2.5 pl-3 text-right font-bold">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {valuation.rows.map((row) => (
                        <tr key={row.product.id} className="border-b border-ink/[0.04] last:border-0">
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-ink">{row.product.name}</p>
                            <p className="mt-0.5 text-[11px] text-ink/35">{row.product.sku} · {baseUnitLabel(row.product.baseUnit)}</p>
                          </td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatQty(row.sacksClosed, 0)}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatQty(row.closedWeightBase)}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatQty(row.bulkBase)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-ink">{formatQty(row.totalBase)}</td>
                          <td className="px-3 py-3 text-right text-ink/45">{formatMoney(row.avgCostBaseCents, { decimals: 2 })}</td>
                          <td className="py-3 pl-3 text-right font-bold text-forest-800">{formatMoney(row.valueCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
          </>
        )
      ) : null}

      {activeTab === "receivables" ? (
        !receivables ? (
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard label="Total por cobrar" value={formatMoney(receivables.totalCents)} hint={`${receivables.rows.length} venta(s) a crédito`} icon={<CircleDollarSign className="h-4 w-4" aria-hidden />} tone="amber" />
              <StatCard label="Clientes con saldo" value={formatQty(new Set(receivables.rows.map((sale) => sale.customerName ?? "Sin nombre")).size, 0)} hint="Agrupado por nombre de cliente" icon={<ReceiptText className="h-4 w-4" aria-hidden />} tone="blue" />
              <StatCard label="Recordatorios" value="WhatsApp" hint="Envía un mensaje con el saldo" icon={<MessageCircle className="h-4 w-4" aria-hidden />} tone="forest" />
            </div>
            <Card className="mt-6">
              <CardHeader title="Cuentas por cobrar" description="Ventas a crédito registradas en el POS. Cada recordatorio abre WhatsApp con el mensaje listo." />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {receivables.rows.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<ReceiptText className="h-6 w-6" aria-hidden />} title="No hay cuentas por cobrar" description="Las ventas con método de pago Crédito aparecen aquí." />
                ) : (
                  <table className="w-full min-w-[780px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Cliente</th>
                        <th className="px-3 py-2.5 font-bold">Comprobante</th>
                        <th className="px-3 py-2.5 font-bold">Fecha</th>
                        <th className="px-3 py-2.5 text-right font-bold">Total</th>
                        <th className="px-3 py-2.5 text-right font-bold">Saldo</th>
                        <th className="py-2.5 pl-3 text-right font-bold">Recordatorio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receivables.rows.map((sale) => (
                        <tr key={sale.id} className="border-b border-ink/[0.04] last:border-0">
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-ink">{sale.customerName ?? "Sin nombre"}</p>
                            <p className="mt-0.5 text-[11px] text-ink/35">{sale.customerPhone ?? "Sin teléfono"}</p>
                          </td>
                          <td className="px-3 py-3 text-ink/55">{sale.number}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs text-ink/45">{formatDateTime(sale.createdAt)}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatMoney(sale.totalCents)}</td>
                          <td className="px-3 py-3 text-right font-bold text-amber-800">{formatMoney(sale.balanceCents)}</td>
                          <td className="py-3 pl-3 text-right">
                            {whatsappEnabled ? (
                              <SendWhatsAppButton
                                variant="secondary"
                                size="sm"
                                label="Recordar"
                                recipientType="customer"
                                phone={sale.customerPhone}
                                recipientName={sale.customerName}
                                message={`Hola ${sale.customerName ?? ""}, te saluda ${business.name}. Te recordamos el saldo pendiente de tu compra ${sale.number}: ${formatMoney(sale.balanceCents)}. ¡Gracias!`}
                                relatedEntity={{ type: "sale", id: sale.id }}
                                purpose="recordatorio_pago"
                                templateParams={[
                                  sale.customerName ?? "cliente",
                                  sale.number,
                                  formatMoney(sale.balanceCents),
                                ]}
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openWhatsApp(
                                    `Hola ${sale.customerName ?? ""}, te saluda ${business.name}. Te recordamos el saldo pendiente de tu compra ${sale.number}: ${formatMoney(sale.balanceCents)}. ¡Gracias!`,
                                    sale.customerPhone,
                                  )
                                }
                                className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-forest-50 px-3 text-xs font-bold text-forest-800 transition hover:bg-forest-100"
                              >
                                <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                                Recordar
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
          </>
        )
      ) : null}

      {activeTab === "payables" ? (
        !payables ? (
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard label="Total por pagar" value={formatMoney(payables.totalCents)} hint={`${payables.rows.length} factura(s) con saldo`} icon={<CircleDollarSign className="h-4 w-4" aria-hidden />} tone="red" />
              <StatCard label="Facturas vencidas" value={formatQty(payables.rows.filter((invoice) => invoice.overdue).length, 0)} hint="Con vencimiento anterior a hoy" icon={<TriangleAlert className="h-4 w-4" aria-hidden />} tone="amber" />
              <StatCard label="Proveedores con saldo" value={formatQty(new Set(payables.rows.map((invoice) => invoice.supplierId)).size, 0)} hint="Agrupado por proveedor" icon={<Package className="h-4 w-4" aria-hidden />} tone="neutral" />
            </div>
            <Card className="mt-6">
              <CardHeader title="Cuentas por pagar" description="Facturas creadas en CMR y OCR. Puedes registrar pagos parciales o totales." />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {payables.rows.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<ReceiptText className="h-6 w-6" aria-hidden />} title="No tienes cuentas por pagar" description="Las facturas de proveedor aparecerán aquí al registrar recepciones." />
                ) : (
                  <table className="w-full min-w-[1040px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Proveedor</th>
                        <th className="px-3 py-2.5 font-bold">Factura</th>
                        <th className="px-3 py-2.5 font-bold">Vencimiento</th>
                        <th className="px-3 py-2.5 text-right font-bold">Total</th>
                        <th className="px-3 py-2.5 text-right font-bold">Pagado</th>
                        <th className="px-3 py-2.5 text-right font-bold">Saldo</th>
                        <th className="px-3 py-2.5 text-right font-bold">Estado</th>
                        {can(role, "payments.manage") ? <th className="py-2.5 pl-3 text-right font-bold">Acción</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {payables.rows.map((invoice: PayableRow) => (
                        <tr key={invoice.id} className="border-b border-ink/[0.04] last:border-0">
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-ink">{invoice.supplierName}</p>
                            <p className="mt-0.5 text-[11px] text-ink/35">Facturada {formatDate(invoice.invoiceDate)}</p>
                          </td>
                          <td className="px-3 py-3 text-ink/60">{invoice.number}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs">
                            {invoice.dueDate ? (
                              <span className={invoice.overdue ? "font-semibold text-red-600" : "text-ink/45"}>
                                {formatDate(invoice.dueDate)}
                                {invoice.overdue ? " · vencida" : ""}
                              </span>
                            ) : (
                              <span className="text-ink/30">Sin fecha</span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatMoney(invoice.totalCents)}</td>
                          <td className="px-3 py-3 text-right text-ink/45">{formatMoney(invoice.paidCents)}</td>
                          <td className="px-3 py-3 text-right font-bold text-ink">{formatMoney(invoice.balanceCents)}</td>
                          <td className="px-3 py-3 text-right">
                            <Badge tone={invoice.status === "PAID" ? "success" : invoice.status === "PARTIAL" ? "warning" : "amber"}>
                              {INVOICE_STATUS_LABELS[invoice.status]}
                            </Badge>
                          </td>
                          {can(role, "payments.manage") ? (
                            <td className="py-3 pl-3 text-right">
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                {whatsappEnabled ? (
                                  <SendWhatsAppButton
                                    variant="secondary"
                                    size="sm"
                                    label="Recordar"
                                    recipientType="supplier"
                                    phone={supplierPhones.get(invoice.supplierId) ?? null}
                                    recipientName={invoice.supplierName}
                                    message={`Hola ${invoice.supplierName}, te saluda ${business.name}. Te recordamos el saldo pendiente de la factura ${invoice.number}: ${formatMoney(invoice.balanceCents)}. Gracias.`}
                                    relatedEntity={{ type: "supplier_invoice", id: invoice.id }}
                                    purpose="recordatorio_pago"
                                    templateParams={[
                                      invoice.supplierName,
                                      invoice.number,
                                      formatMoney(invoice.balanceCents),
                                    ]}
                                  />
                                ) : null}
                                <Button variant="secondary" size="sm" onClick={() => setPaymentInvoice(invoice)}>
                                  Registrar pago
                                </Button>
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
          </>
        )
      ) : null}

      {activeTab === "audit" ? (
        !openings || !shrinkage ? (
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        ) : (
          <div className="space-y-6">
            <Card>
              <CardHeader
                title="Aperturas de bulto"
                description="Cada apertura convierte un bulto cerrado en granel con su peso real y queda auditada."
                action={<Badge tone="outline">{openings.length}</Badge>}
              />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {openings.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<Package className="h-6 w-6" aria-hidden />} title="Sin aperturas registradas" />
                ) : (
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Fecha</th>
                        <th className="px-3 py-2.5 font-bold">Producto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Bultos</th>
                        <th className="px-3 py-2.5 text-right font-bold">Peso a granel</th>
                        <th className="px-3 py-2.5 font-bold">Responsable</th>
                        <th className="py-2.5 pl-3 font-bold">Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {openings.map((movement) => (
                        <tr key={movement.id} className="border-b border-ink/[0.04] last:border-0">
                          <td className="whitespace-nowrap py-3 pr-3 text-xs text-ink/45">{formatDateTime(movement.createdAt)}</td>
                          <td className="px-3 py-3 font-semibold text-ink">{productNames.get(movement.productId) ?? "Producto"}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{Math.abs(movement.sacksDelta)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-amber-800">{formatQty(movement.bulkDelta)}</td>
                          <td className="px-3 py-3 text-xs text-ink/50">{movement.userName}</td>
                          <td className="max-w-[320px] py-3 pl-3 text-xs leading-relaxed text-ink/50">{movement.notes ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Mermas de granel"
                description="Pérdidas reconocidas de producto suelto. El valor es el costo perdido según el costo promedio del kardex."
                action={
                  <button
                    type="button"
                    disabled={!shrinkage}
                    onClick={() => {
                      const rows: Array<Array<string | number | null>> = [
                        ["Fecha", "Producto", "Cantidad", "Costo perdido", "Usuario", "Motivo"],
                        ...shrinkage.map((movement) => [
                          formatDateTime(movement.createdAt),
                          productNames.get(movement.productId) ?? movement.productId,
                          Math.abs(movement.qtyBase),
                          moneyCsv(Math.abs(movement.totalCostCents)),
                          movement.userName,
                          movement.notes ?? "",
                        ]),
                      ];
                      downloadCsv(`mermas-de-granel-${csvDate(new Date())}.csv`, rows);
                    }}
                    className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-ink/10 bg-white px-3 text-xs font-semibold text-ink/55 transition hover:bg-stone-50"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    CSV
                  </button>
                }
              />
              <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
                {shrinkage.length === 0 ? (
                  <EmptyState className="border-0 bg-stone-50/70 py-10" icon={<TriangleAlert className="h-6 w-6" aria-hidden />} title="Sin mermas registradas" />
                ) : (
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                        <th className="py-2.5 pr-3 font-bold">Fecha</th>
                        <th className="px-3 py-2.5 font-bold">Producto</th>
                        <th className="px-3 py-2.5 text-right font-bold">Cantidad</th>
                        <th className="px-3 py-2.5 text-right font-bold">Costo perdido</th>
                        <th className="px-3 py-2.5 font-bold">Responsable</th>
                        <th className="py-2.5 pl-3 font-bold">Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shrinkage.map((movement) => (
                        <tr key={movement.id} className="border-b border-ink/[0.04] last:border-0">
                          <td className="whitespace-nowrap py-3 pr-3 text-xs text-ink/45">{formatDateTime(movement.createdAt)}</td>
                          <td className="px-3 py-3 font-semibold text-ink">{productNames.get(movement.productId) ?? "Producto"}</td>
                          <td className="px-3 py-3 text-right font-semibold text-red-600">{formatQty(Math.abs(movement.qtyBase))}</td>
                          <td className="px-3 py-3 text-right text-ink/55">{formatMoney(Math.abs(movement.totalCostCents))}</td>
                          <td className="px-3 py-3 text-xs text-ink/50">{movement.userName}</td>
                          <td className="max-w-[320px] py-3 pl-3 text-xs leading-relaxed text-ink/50">{movement.notes ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
          </div>
        )
      ) : null}

      <SupplierPaymentModal
        open={Boolean(paymentInvoice)}
        onClose={() => setPaymentInvoice(null)}
        invoice={paymentInvoice}
        actor={actor}
      />
    </div>
  );
}

export default function ReportsPage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  if (!can(user.role, "reports.view")) {
    return <PermissionDenied title="Tu rol no tiene acceso a reportes" />;
  }
  return <ReportsView />;
}
