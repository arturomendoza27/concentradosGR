import { db } from "@/lib/db/db";
import { roundMoney } from "./money";
import type {
  KardexMovement,
  Product,
  PurchaseOrder,
  Sale,
  SaleItem,
  SalePayment,
  SupplierInvoice,
} from "./types";

export interface MoneyTotals {
  revenueCents: number;
  costCents: number;
  profitCents: number;
  marginPercent: number | null;
}

export interface ProfitRow {
  productId: string;
  productName: string;
  sack: MoneyTotals;
  bulk: MoneyTotals;
  total: MoneyTotals;
}

export interface ProfitReport {
  byKind: { SACK: MoneyTotals; BULK: MoneyTotals };
  totals: MoneyTotals;
  rows: ProfitRow[];
}

export interface InventoryValuationRow {
  product: Product;
  sacksClosed: number;
  closedWeightBase: number;
  bulkBase: number;
  totalBase: number;
  avgCostBaseCents: number;
  valueCents: number;
}

export interface PayableRow extends SupplierInvoice {
  balanceCents: number;
  overdue: boolean;
}

export interface ReceivableRow extends Sale {
  balanceCents: number;
}

export interface DailySeriesPoint {
  date: string;
  label: string;
  revenueCents: number;
  profitCents: number;
  salesCount: number;
}

export interface SalesRangeData {
  sales: Sale[];
  items: SaleItem[];
  payments: SalePayment[];
}

export interface DashboardData {
  today: ProfitReport;
  todaySalesCount: number;
  series: DailySeriesPoint[];
  payables: { totalCents: number; overdueCount: number; invoiceCount: number };
  receivablesCents: number;
  lowStock: Product[];
  openOrders: PurchaseOrder[];
}

function emptyTotals(): MoneyTotals {
  return { revenueCents: 0, costCents: 0, profitCents: 0, marginPercent: null };
}

function finalize(totals: MoneyTotals): MoneyTotals {
  return {
    ...totals,
    revenueCents: roundMoney(totals.revenueCents),
    costCents: roundMoney(totals.costCents),
    profitCents: roundMoney(totals.profitCents),
    marginPercent: totals.revenueCents > 0 ? (totals.profitCents / totals.revenueCents) * 100 : null,
  };
}

function addItem(target: MoneyTotals, item: SaleItem): void {
  target.revenueCents += item.netCents;
  target.costCents += item.costCents;
  target.profitCents += item.profitCents;
}

export function buildProfitReport(items: SaleItem[]): ProfitReport {
  const byKind = { SACK: emptyTotals(), BULK: emptyTotals() };
  const rows = new Map<string, ProfitRow>();
  const totals = emptyTotals();

  for (const item of items) {
    addItem(byKind[item.presentationKind], item);
    addItem(totals, item);
    let row = rows.get(item.productId);
    if (!row) {
      row = {
        productId: item.productId,
        productName: item.productName,
        sack: emptyTotals(),
        bulk: emptyTotals(),
        total: emptyTotals(),
      };
      rows.set(item.productId, row);
    }
    addItem(row[item.presentationKind === "SACK" ? "sack" : "bulk"], item);
    addItem(row.total, item);
  }

  return {
    byKind: { SACK: finalize(byKind.SACK), BULK: finalize(byKind.BULK) },
    totals: finalize(totals),
    rows: Array.from(rows.values())
      .map((row) => ({
        ...row,
        sack: finalize(row.sack),
        bulk: finalize(row.bulk),
        total: finalize(row.total),
      }))
      .sort((a, b) => b.total.profitCents - a.total.profitCents),
  };
}

async function loadItemsForSales(sales: Sale[]): Promise<SaleItem[]> {
  if (!sales.length) return [];
  return db.saleItems.where("saleId").anyOf(sales.map((sale) => sale.id)).toArray();
}

export async function getProfitReport(from: Date, to: Date): Promise<ProfitReport> {
  const sales = await db.sales
    .where("createdAt")
    .between(from.toISOString(), to.toISOString(), true, false)
    .toArray();
  const items = await loadItemsForSales(sales);
  return buildProfitReport(items);
}

export async function getSalesRangeData(from: Date, to: Date): Promise<SalesRangeData> {
  const sales = await db.sales
    .where("createdAt")
    .between(from.toISOString(), to.toISOString(), true, false)
    .toArray();
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const items = await loadItemsForSales(sales);
  const payments = sales.length
    ? await db.salePayments.where("saleId").anyOf(sales.map((sale) => sale.id)).toArray()
    : [];
  return { sales, items, payments };
}

export async function getInventoryValuation(): Promise<{
  rows: InventoryValuationRow[];
  totalValueCents: number;
  totalBase: number;
  totalSacksClosed: number;
}> {
  const products = (await db.products.toArray())
    .filter((product) => product.active && !product.deletedAt)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  const rows: InventoryValuationRow[] = products.map((product) => {
    const closedWeightBase = product.stockClosedBase;
    const bulkBase = product.stockBulkBase;
    const totalBase = closedWeightBase + bulkBase;
    return {
      product,
      sacksClosed: product.stockSacksClosed,
      closedWeightBase,
      bulkBase,
      totalBase,
      avgCostBaseCents: product.avgCostBaseCents,
      valueCents: roundMoney(totalBase * product.avgCostBaseCents),
    };
  });
  return {
    rows,
    totalValueCents: rows.reduce((sum, row) => sum + row.valueCents, 0),
    totalBase: rows.reduce((sum, row) => sum + row.totalBase, 0),
    totalSacksClosed: rows.reduce((sum, row) => sum + row.sacksClosed, 0),
  };
}

export async function getPayables(): Promise<{ rows: PayableRow[]; totalCents: number }> {
  const invoices = (await db.supplierInvoices.toArray())
    .filter((invoice) => invoice.totalCents - invoice.paidCents > 0)
    .map((invoice) => {
      const balanceCents = invoice.totalCents - invoice.paidCents;
      const overdue = Boolean(invoice.dueDate && new Date(invoice.dueDate).getTime() < Date.now());
      return { ...invoice, balanceCents, overdue };
    })
    .sort((a, b) => {
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return b.createdAt.localeCompare(a.createdAt);
    });
  return { rows: invoices, totalCents: invoices.reduce((sum, invoice) => sum + invoice.balanceCents, 0) };
}

export async function getReceivables(): Promise<{ rows: ReceivableRow[]; totalCents: number }> {
  const sales = (await db.sales.toArray())
    .filter((sale) => sale.creditCents > 0)
    .map((sale) => ({ ...sale, balanceCents: sale.creditCents }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { rows: sales, totalCents: sales.reduce((sum, sale) => sum + sale.balanceCents, 0) };
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export async function getDailySeries(days = 7): Promise<DailySeriesPoint[]> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const end = new Date();
  end.setHours(23, 59, 59, 999);

  const sales = await db.sales.where("createdAt").between(start.toISOString(), end.toISOString(), true, true).toArray();
  const items = await loadItemsForSales(sales);
  const itemsBySale = new Map<string, SaleItem[]>();
  for (const item of items) {
    const list = itemsBySale.get(item.saleId) ?? [];
    list.push(item);
    itemsBySale.set(item.saleId, list);
  }

  const buckets = new Map<string, DailySeriesPoint>();
  for (let i = 0; i < days; i += 1) {
    const day = new Date(start);
    day.setDate(start.getDate() + i);
    const key = dateKey(day);
    buckets.set(key, {
      date: key,
      label: day.toLocaleDateString("es-CO", { weekday: "short", day: "numeric" }),
      revenueCents: 0,
      profitCents: 0,
      salesCount: 0,
    });
  }
  for (const sale of sales) {
    const bucket = buckets.get(dateKey(new Date(sale.createdAt)));
    if (!bucket) continue;
    bucket.revenueCents += sale.totalCents;
    bucket.salesCount += 1;
    bucket.profitCents += (itemsBySale.get(sale.id) ?? []).reduce((sum, item) => sum + item.profitCents, 0);
  }
  return Array.from(buckets.values());
}

export async function getRecentMovements(type: KardexMovement["type"], limit = 80): Promise<KardexMovement[]> {
  const movements = await db.kardexMovements.where("type").equals(type).toArray();
  return movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export async function getOpenings(limit = 80): Promise<KardexMovement[]> {
  return getRecentMovements("APERTURA_BULTO", limit);
}

export async function getShrinkage(limit = 80): Promise<KardexMovement[]> {
  return getRecentMovements("MERMA_GRANEL", limit);
}

export async function getDashboardData(): Promise<DashboardData> {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  const [today, todaySalesCount, series, payables, receivables, products, orders] = await Promise.all([
    getProfitReport(from, to),
    db.sales.where("createdAt").between(from.toISOString(), to.toISOString(), true, false).count(),
    getDailySeries(7),
    getPayables(),
    getReceivables(),
    db.products.toArray(),
    db.purchaseOrders.toArray(),
  ]);
  const lowStock = products.filter(
    (product) =>
      product.active &&
      !product.deletedAt &&
      product.stockClosedBase + product.stockBulkBase <= product.minStockBase,
  );
  const openOrders = orders.filter((order) => order.status !== "CLOSED" && order.status !== "CANCELLED");
  return {
    today,
    todaySalesCount,
    series,
    payables: {
      totalCents: payables.totalCents,
      overdueCount: payables.rows.filter((row) => row.overdue).length,
      invoiceCount: payables.rows.length,
    },
    receivablesCents: receivables.totalCents,
    lowStock,
    openOrders,
  };
}
