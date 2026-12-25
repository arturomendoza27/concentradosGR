"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight, Layers, Package, Plus, Scale, Search, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { db } from "@/lib/db/db";
import { getInventoryValuation } from "@/lib/domain/reports";
import { baseUnitLabel } from "@/lib/domain/labels";
import { can } from "@/lib/domain/permissions";
import { useAuthStore } from "@/lib/auth/auth-store";
import { formatMoney, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Category, Presentation, Product } from "@/lib/domain/types";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard } from "@/components/ui/misc";
import { ProductFormModal } from "@/components/inventory/product-form-modal";
import { BulkPriceModal } from "@/components/inventory/bulk-price-modal";

interface CatalogData {
  products: Product[];
  presentations: Presentation[];
  categories: Category[];
}

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function InventoryPage() {
  const user = useAuthStore((state) => state.user);
  const role = user?.role ?? "CASHIER";
  const router = useRouter();
  const catalog = useLiveQuery<CatalogData>(async () => {
    const [products, presentations, categories] = await Promise.all([
      db.products.filter((product) => product.active && !product.deletedAt).toArray(),
      db.presentations.filter((presentation) => presentation.active).toArray(),
      db.categories.toArray(),
    ]);
    return {
      products: products.sort((a, b) => a.name.localeCompare(b.name, "es")),
      presentations: presentations.sort((a, b) => a.sortOrder - b.sortOrder),
      categories: categories.sort((a, b) => a.name.localeCompare(b.name, "es")),
    };
  }, []);
  const valuation = useLiveQuery(() => getInventoryValuation(), []);
  const canEdit = can(role, "inventory.edit");
  const canPrices = can(role, "pricing.bulk");
  const canSeeCosts = canEdit || can(role, "reports.profit");

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [lowOnly, setLowOnly] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [priceOpen, setPriceOpen] = useState(false);

  const presentationsByProduct = useMemo(() => {
    const map = new Map<string, Presentation[]>();
    for (const presentation of catalog?.presentations ?? []) {
      const list = map.get(presentation.productId) ?? [];
      list.push(presentation);
      map.set(presentation.productId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder);
    }
    return map;
  }, [catalog]);

  const categoriesById = useMemo(
    () => new Map((catalog?.categories ?? []).map((category) => [category.id, category])),
    [catalog],
  );

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const term = fold(search.trim());
    return catalog.products.filter((product) => {
      if (categoryFilter !== "all" && product.categoryId !== categoryFilter) return false;
      if (lowOnly && product.stockClosedBase + product.stockBulkBase > product.minStockBase) return false;
      if (!term) return true;
      return (
        fold(product.name).includes(term) ||
        fold(product.sku).includes(term) ||
        fold(product.barcode ?? "").includes(term)
      );
    });
  }, [catalog, search, categoryFilter, lowOnly]);

  const alertCount = useMemo(
    () => (catalog?.products ?? []).filter((product) => product.stockClosedBase + product.stockBulkBase <= product.minStockBase).length,
    [catalog],
  );

  if (!catalog || valuation === undefined) {
    return (
      <div>
        <div className="h-24 animate-pulse rounded-3xl bg-white/70" />
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-28 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Catálogo"
        title="Inventario"
        description="Bultos cerrados y granel viven en el mismo producto, con su propio stock, precio y margen. Toca un producto para ver su kardex."
        actions={
          <>
            {canPrices ? (
              <button type="button" className={buttonClasses({ variant: "secondary", size: "md" })} onClick={() => setPriceOpen(true)}>
                <SlidersHorizontal className="h-4 w-4" aria-hidden />
                Actualizar precios
              </button>
            ) : null}
            {canEdit ? (
              <button type="button" className={buttonClasses({ variant: "primary", size: "md" })} onClick={() => setFormOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden />
                Nuevo producto
              </button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Productos activos"
          value={formatQty(catalog.products.length, 0)}
          hint={`${catalog.presentations.length} presentaciones de venta`}
          icon={<Layers className="h-4 w-4" aria-hidden />}
          tone="forest"
        />
        <StatCard
          label="Productos en alerta"
          value={formatQty(alertCount, 0)}
          hint="En o por debajo del stock mínimo"
          icon={<TriangleAlert className="h-4 w-4" aria-hidden />}
          tone="red"
        />
        {canSeeCosts ? (
          <StatCard
            label="Inventario valorizado"
            value={formatMoney(valuation.totalValueCents)}
            hint={`${formatQty(valuation.totalBase)} unidades base · ${valuation.totalSacksClosed} bultos cerrados`}
            icon={<Scale className="h-4 w-4" aria-hidden />}
            tone="amber"
          />
        ) : (
          <StatCard
            label="Total de bultos cerrados"
            value={formatQty(valuation.totalSacksClosed, 0)}
            hint="Bultos intactos listos para vender"
            icon={<Scale className="h-4 w-4" aria-hidden />}
            tone="amber"
          />
        )}
      </div>

      <div className="mt-6 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/30" aria-hidden />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar por nombre, SKU o código de barras…"
              aria-label="Buscar productos"
              className="h-12 w-full rounded-2xl border border-ink/[0.08] bg-white pl-11 pr-4 text-base text-ink shadow-sm outline-none transition placeholder:text-ink/30 focus:border-forest-600 focus:ring-4 focus:ring-700/10 sm:text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setLowOnly((value) => !value)}
            aria-pressed={lowOnly}
            className={cn(
              "inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-semibold transition",
              lowOnly
                ? "border-amber-300 bg-amber-100 text-amber-950"
                : "border-ink/[0.08] bg-white text-ink/55 hover:bg-stone-50 hover:text-ink",
            )}
          >
            <TriangleAlert className="h-4 w-4" aria-hidden />
            Solo stock bajo
            <span className="rounded-full bg-white/70 px-2 py-0.5 text-[11px] font-bold">{alertCount}</span>
          </button>
        </div>
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <button
            type="button"
            onClick={() => setCategoryFilter("all")}
            className={cn(
              "inline-flex h-11 shrink-0 items-center rounded-full border px-3.5 text-xs font-bold transition",
              categoryFilter === "all" ? "border-forest-700 bg-forest-700 text-white" : "border-ink/[0.07] bg-white text-ink/50 hover:text-ink",
            )}
          >
            Todas
          </button>
          {catalog.categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setCategoryFilter(category.id)}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
                categoryFilter === category.id ? "border-forest-700 bg-forest-700 text-white" : "border-ink/[0.07] bg-white text-ink/50 hover:text-ink",
              )}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: category.color }} />
              {category.name}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<Package className="h-6 w-6" aria-hidden />}
          title={catalog.products.length === 0 ? "Tu inventario está vacío" : "No hay productos con esos filtros"}
          description={
            catalog.products.length === 0
              ? "Crea tu primer producto y define si se vende por bulto, por granel o de las dos formas."
              : "Prueba limpiar la búsqueda o cambiar la categoría."
          }
          action={
            catalog.products.length === 0 && canEdit ? (
              <button type="button" className={buttonClasses({ variant: "primary" })} onClick={() => setFormOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden />
                Crear producto
              </button>
            ) : null
          }
        />
      ) : (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((product) => {
            const total = product.stockClosedBase + product.stockBulkBase;
            const low = total <= product.minStockBase;
            const category = categoriesById.get(product.categoryId);
            const baseLabel = baseUnitLabel(product.baseUnit);
            const productPresentations = presentationsByProduct.get(product.id) ?? [];
            const totalProgress = product.minStockBase > 0 ? Math.min(100, (total / product.minStockBase) * 100) : low ? 0 : 100;
            return (
              <Link
                key={product.id}
                href={`/inventario/${product.id}`}
                className="group flex flex-col rounded-3xl border border-ink/[0.06] bg-white p-4 shadow-card transition hover:-translate-y-0.5 hover:border-forest-700/20 hover:shadow-soft"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.13em] text-ink/35">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: category?.color ?? "#0F5C4A" }} />
                      {category?.name ?? "Sin categoría"}
                    </p>
                    <h3 className="mt-1.5 text-base font-bold leading-snug text-ink group-hover:text-forest-800">{product.name}</h3>
                    <p className="mt-1 text-[11px] font-medium text-ink/35">
                      {product.sku}
                      {product.barcode ? ` · ${product.barcode}` : ""}
                    </p>
                  </div>
                  {low ? <Badge tone="warning">Stock bajo</Badge> : <Badge tone="success">Disponible</Badge>}
                </div>

                <div className="mt-4 rounded-2xl bg-stone-50 p-3.5">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink/35">Stock total</p>
                      <p className="mt-0.5 font-display text-2xl font-semibold leading-none text-ink">
                        {formatQty(total)} <span className="text-sm font-medium text-ink/40">{baseLabel}</span>
                      </p>
                    </div>
                    <div className="text-right text-[11px] font-medium leading-relaxed text-ink/45">
                      <p className="inline-flex items-center gap-1.5">
                        <Package className="h-3.5 w-3.5 text-forest-700" aria-hidden />
                        {product.stockSacksClosed} bulto{product.stockSacksClosed === 1 ? "" : "s"} cerrado{product.stockSacksClosed === 1 ? "" : "s"}
                      </p>
                      <p className="mt-0.5 inline-flex items-center gap-1.5">
                        <Scale className="h-3.5 w-3.5 text-amber-600" aria-hidden />
                        {formatQty(product.stockBulkBase)} {baseLabel} a granel
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white">
                    <div
                      className={cn("h-full rounded-full transition-all", low ? "bg-amber-400" : "bg-forest-600/70")}
                      style={{ width: `${Math.max(4, totalProgress)}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[10px] text-ink/35">
                    Mínimo {formatQty(product.minStockBase)} {baseLabel}
                    {canSeeCosts ? ` · costo promedio ${formatMoney(product.avgCostBaseCents, { decimals: 2 })}/${baseLabel}` : ""}
                  </p>
                </div>

                <div className="mt-3 flex flex-1 flex-wrap content-start gap-1.5">
                  {productPresentations.slice(0, 3).map((presentation) => (
                    <span
                      key={presentation.id}
                      className="inline-flex items-center gap-1 rounded-full border border-ink/[0.06] bg-white px-2.5 py-1 text-[10px] font-semibold text-ink/55"
                    >
                      {presentation.name}
                      <span className="font-bold text-ink/80">{formatMoney(presentation.salePriceCents)}</span>
                    </span>
                  ))}
                  {productPresentations.length > 3 ? (
                    <span className="px-1 py-1 text-[10px] font-semibold text-ink/35">+{productPresentations.length - 3}</span>
                  ) : null}
                </div>

                <div className="mt-3 flex items-center justify-end border-t border-ink/[0.05] pt-3 text-xs font-bold text-forest-700">
                  Ver kardex
                  <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {formOpen ? (
        <ProductFormModal
          onClose={() => setFormOpen(false)}
          product={null}
          presentations={[]}
          categories={catalog.categories}
          canEditCost
          onSaved={(product) => router.push(`/inventario/${product.id}`)}
        />
      ) : null}
      <BulkPriceModal open={priceOpen} onClose={() => setPriceOpen(false)} categories={catalog.categories} />
    </div>
  );
}
