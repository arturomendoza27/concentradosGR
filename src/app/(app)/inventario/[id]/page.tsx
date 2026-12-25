"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowLeftRight,
  History,
  Package,
  PackageOpen,
  Pencil,
  Scale,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { deleteProduct } from "@/lib/domain/inventory";
import { errorMessage } from "@/lib/domain/errors";
import { can } from "@/lib/domain/permissions";
import { baseUnitLabel, MOVEMENT_LABELS, PRESENTATION_KIND_LABELS } from "@/lib/domain/labels";
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { KardexMovement, MovementType } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/modal";
import { BackLink, EmptyState, PageHeader, StatCard } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { ProductFormModal } from "@/components/inventory/product-form-modal";
import { AdjustStockModal, OpenSackModal } from "@/components/inventory/stock-adjustment-modal";

const MOVEMENT_TONE_CLASS: Record<MovementType, string> = {
  RECEPCION: "bg-emerald-50 text-emerald-700 border-emerald-200",
  VENTA_BULTO: "bg-forest-50 text-forest-800 border-forest-200",
  VENTA_GRANEL: "bg-amber-50 text-amber-800 border-amber-200",
  APERTURA_BULTO: "bg-amber-100 text-amber-900 border-amber-300",
  AJUSTE_POSITIVO: "bg-sky-50 text-sky-800 border-sky-200",
  AJUSTE_NEGATIVO: "bg-red-50 text-red-700 border-red-200",
  MERMA_GRANEL: "bg-red-50 text-red-700 border-red-200",
  DEVOLUCION: "bg-sky-50 text-sky-800 border-sky-200",
};

function MovementPill({ type }: { type: MovementType }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none", MOVEMENT_TONE_CLASS[type])}>
      {MOVEMENT_LABELS[type]}
    </span>
  );
}

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const actor = useActor();
  const role = user?.role ?? "CASHIER";
  const canEdit = can(role, "inventory.edit");
  const canAdjust = can(role, "inventory.adjust");
  const canSeeCosts = canEdit || can(role, "reports.profit");

  const data = useLiveQuery(async () => {
    if (!id) return null;
    const product = await db.products.get(id);
    if (!product) return { product: null, presentations: [], movements: [], lots: [], categories: [] };
    const [presentations, movements, lots, categories] = await Promise.all([
      db.presentations.where("productId").equals(id).toArray(),
      db.kardexMovements.where("productId").equals(id).toArray(),
      db.sackLots.where("[productId+status]").equals([id, "SEALED"]).toArray(),
      db.categories.toArray(),
    ]);
    return {
      product,
      presentations: presentations.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
      movements: movements.sort((a, b) => b.sequence - a.sequence),
      lots: lots.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id)),
      categories,
    };
  }, [id]);

  const [formOpen, setFormOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [openSackOpen, setOpenSackOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const categories = data?.categories ?? [];

  const current = data?.product ?? null;
  const canEditCost = Boolean(current && data && data.movements.length === 0 && current.stockClosedBase + current.stockBulkBase <= 0.000001);

  const stockLotsByPresentation = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const lot of data?.lots ?? []) {
      counts[lot.presentationId] = (counts[lot.presentationId] ?? 0) + 1;
    }
    return counts;
  }, [data]);

  const handleDelete = async () => {
    if (!actor || !current || deleting) return;
    setDeleting(true);
    try {
      await deleteProduct(current.id, actor);
      toast.success("Producto archivado. Ya no se vende en el POS.");
      router.push("/inventario");
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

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

  if (!current) {
    return (
      <div>
        <BackLink href="/inventario">Volver a inventario</BackLink>
        <EmptyState
          icon={<Package className="h-6 w-6" aria-hidden />}
          title="Producto no encontrado"
          description="Puede que se haya archivado o que el enlace ya no sea válido."
          action={
            <Link href="/inventario" className={buttonClasses({ variant: "primary" })}>
              Ir a inventario
            </Link>
          }
        />
      </div>
    );
  }

  const totalBase = current.stockClosedBase + current.stockBulkBase;
  const low = totalBase <= current.minStockBase;
  const category = categories.find((item) => item.id === current.categoryId);
  const stockValueCents = Math.round(totalBase * current.avgCostBaseCents);
  const baseLabel = baseUnitLabel(current.baseUnit);
  const sackPresentations = data.presentations.filter((presentation) => presentation.kind === "SACK");
  const hasSealedSacks = current.stockSacksClosed > 0;

  return (
    <div>
      <BackLink href="/inventario">Volver a inventario</BackLink>
      <PageHeader
        eyebrow={category?.name ?? "Producto"}
        title={current.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>SKU {current.sku}</span>
            {current.barcode ? <span>· Código {current.barcode}</span> : null}
            {current.location ? <span>· Ubicación {current.location}</span> : null}
            <span>· Unidad base {baseLabel}</span>
            {low ? <Badge tone="warning">Stock bajo</Badge> : <Badge tone="success">Stock saludable</Badge>}
            {!current.active ? <Badge tone="neutral">Archivado</Badge> : null}
          </span>
        }
        actions={
          canEdit || canAdjust ? (
            <>
              {canAdjust ? (
                <button
                  type="button"
                  className={buttonClasses({ variant: "amber", size: "md" })}
                  disabled={!hasSealedSacks}
                  title={hasSealedSacks ? "Convertir bultos cerrados en granel" : "No hay bultos cerrados para abrir"}
                  onClick={() => setOpenSackOpen(true)}
                >
                  <PackageOpen className="h-4 w-4" aria-hidden />
                  Abrir bulto
                </button>
              ) : null}
              {canAdjust ? (
                <button type="button" className={buttonClasses({ variant: "secondary", size: "md" })} onClick={() => setAdjustOpen(true)}>
                  <ArrowLeftRight className="h-4 w-4" aria-hidden />
                  Ajustar stock
                </button>
              ) : null}
              {canEdit ? (
                <button type="button" className={buttonClasses({ variant: "secondary", size: "md" })} onClick={() => setFormOpen(true)}>
                  <Pencil className="h-4 w-4" aria-hidden />
                  Editar
                </button>
              ) : null}
              {canEdit && totalBase <= 0.000001 ? (
                <button
                  type="button"
                  aria-label="Eliminar producto"
                  title="Eliminar producto sin stock"
                  className={buttonClasses({ variant: "ghost", size: "icon" })}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="h-4 w-4 text-ink/35" aria-hidden />
                </button>
              ) : null}
            </>
          ) : null
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Stock total"
          value={`${formatQty(totalBase)} ${baseLabel}`}
          hint={`Mínimo ${formatQty(current.minStockBase)} ${baseLabel}`}
          icon={<Package className="h-4 w-4" aria-hidden />}
          tone="forest"
        />
        <StatCard
          label="Bultos cerrados"
          value={formatQty(current.stockSacksClosed, 0)}
          hint={`${formatQty(current.stockClosedBase)} ${baseLabel} reales en bultos`}
          icon={<PackageOpen className="h-4 w-4" aria-hidden />}
          tone="blue"
        />
        <StatCard
          label="Granel disponible"
          value={`${formatQty(current.stockBulkBase)} ${baseLabel}`}
          hint="Listo para vender por peso o unidad"
          icon={<Scale className="h-4 w-4" aria-hidden />}
          tone="amber"
        />
        {canSeeCosts ? (
          <StatCard
            label="Costo promedio"
            value={formatMoney(current.avgCostBaseCents, { decimals: 2 })}
            hint={`por ${baseLabel} · inventario valorizado ${formatMoney(stockValueCents)}`}
            icon={<History className="h-4 w-4" aria-hidden />}
            tone="neutral"
          />
        ) : (
          <StatCard
            label="Presentaciones"
            value={formatQty(data.presentations.filter((presentation) => presentation.active).length, 0)}
            hint="Opciones de venta activas"
            icon={<History className="h-4 w-4" aria-hidden />}
            tone="neutral"
          />
        )}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader
            title="Presentaciones de venta"
            description="El precio y el margen se calculan de forma independiente para bultos y granel."
          />
          <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                  <th className="py-2.5 pr-3 font-bold">Presentación</th>
                  <th className="px-3 py-2.5 text-right font-bold">Factor</th>
                  <th className="px-3 py-2.5 text-right font-bold">Precio venta</th>
                  {canSeeCosts ? <th className="px-3 py-2.5 text-right font-bold">Costo</th> : null}
                  {canSeeCosts ? <th className="px-3 py-2.5 text-right font-bold">Margen</th> : null}
                  <th className="py-2.5 pl-3 text-right font-bold">Bultos</th>
                </tr>
              </thead>
              <tbody>
                {data.presentations.map((presentation) => {
                  const cost = current.avgCostBaseCents * presentation.factor;
                  const margin = presentation.salePriceCents > 0 ? ((presentation.salePriceCents - cost) / presentation.salePriceCents) * 100 : null;
                  return (
                    <tr key={presentation.id} className="border-b border-ink/[0.04] last:border-0">
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink">{presentation.name}</span>
                          <Badge tone={presentation.kind === "SACK" ? "forest" : "amber"}>{PRESENTATION_KIND_LABELS[presentation.kind]}</Badge>
                          {presentation.isDefault ? <Badge tone="outline">Predeterminada</Badge> : null}
                          {!presentation.active ? <Badge tone="neutral">Inactiva</Badge> : null}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right text-ink/55">
                        {formatQty(presentation.factor)} {baseLabel}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-ink">{formatMoney(presentation.salePriceCents)}</td>
                      {canSeeCosts ? (
                        <td className="px-3 py-3 text-right text-ink/55">{formatMoney(cost, { decimals: 2 })}</td>
                      ) : null}
                      {canSeeCosts ? (
                        <td className="px-3 py-3 text-right text-ink/55">{formatPercent(margin)}</td>
                      ) : null}
                      <td className="py-3 pl-3 text-right text-ink/55">
                        {presentation.kind === "SACK" ? `${stockLotsByPresentation[presentation.id] ?? 0}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Lotes de bultos cerrados"
            description="Cada bulto guarda su peso real de recepción. Se consumen por FIFO."
            action={data.lots.length > 0 ? <Badge tone="forest">{data.lots.length} cerrado{data.lots.length === 1 ? "" : "s"}</Badge> : null}
          />
          <div className="p-5 pt-3 sm:p-6 sm:pt-3">
            {data.lots.length === 0 ? (
              <EmptyState
                className="border-0 bg-stone-50/70 py-8"
                icon={<Package className="h-6 w-6" aria-hidden />}
                title="Sin bultos cerrados"
                description="El stock de bultos aparece aquí cuando recibes una compra o haces un ajuste positivo."
              />
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {data.lots.slice(0, 30).map((lot) => {
                  const presentation = data.presentations.find((item) => item.id === lot.presentationId);
                  return (
                    <div key={lot.id} className="flex items-center justify-between gap-3 rounded-2xl border border-ink/[0.05] px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{presentation?.name ?? "Bulto"}</p>
                        <p className="mt-0.5 text-[11px] text-ink/40">Recibido {formatDate(lot.receivedAt)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-bold text-ink">
                          {formatQty(lot.weightBase)} {baseLabel}
                        </p>
                        <p className="mt-0.5 text-[10px] font-medium text-ink/35">peso real</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Kardex del producto"
          description="Movimientos en unidad base y composición dual: bultos cerrados y granel después de cada movimiento. El costo promedio usa el peso real."
          action={<Badge tone="outline">{data.movements.length} movimiento{data.movements.length === 1 ? "" : "s"}</Badge>}
        />
        {data.movements.length === 0 ? (
          <div className="p-5 sm:p-6">
            <EmptyState
              className="border-0 bg-stone-50/70 py-10"
              icon={<History className="h-6 w-6" aria-hidden />}
              title="Aún no hay movimientos"
              description="Las compras, ventas, aperturas de bulto y ajustes aparecerán aquí en orden."
            />
          </div>
        ) : (
          <div className="table-scroll mt-2 px-5 pb-5 sm:px-6 sm:pb-6">
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead>
                <tr className="border-b border-ink/[0.06] text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">
                  <th className="py-2.5 pr-3 font-bold">Fecha</th>
                  <th className="px-3 py-2.5 font-bold">Movimiento</th>
                  <th className="px-3 py-2.5 font-bold">Concepto</th>
                  <th className="px-3 py-2.5 text-right font-bold">Cantidad base</th>
                  {canSeeCosts ? <th className="px-3 py-2.5 text-right font-bold">Costo unit.</th> : null}
                  {canSeeCosts ? <th className="px-3 py-2.5 text-right font-bold">Valor</th> : null}
                  <th className="px-3 py-2.5 text-right font-bold">Saldo bultos</th>
                  <th className="px-3 py-2.5 text-right font-bold">Saldo granel</th>
                  <th className="py-2.5 pl-3 text-right font-bold">Saldo total</th>
                </tr>
              </thead>
              <tbody>
                {data.movements.slice(0, 120).map((movement) => (
                  <tr key={movement.id} className="border-b border-ink/[0.04] align-top last:border-0">
                    <td className="whitespace-nowrap py-3 pr-3 text-xs text-ink/45">
                      <span className="block">{formatDateTime(movement.createdAt)}</span>
                      <span className="mt-0.5 block text-[10px] text-ink/25">#{movement.sequence}</span>
                    </td>
                    <td className="px-3 py-3">
                      <MovementPill type={movement.type} />
                    </td>
                    <td className="max-w-[280px] px-3 py-3 text-xs leading-relaxed text-ink/60">
                      {movement.notes ?? "—"}
                      <span className="mt-1 block text-[10px] text-ink/30">{movement.userName}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-semibold text-ink/70">
                      {movement.qtyBase > 0 ? "+" : ""}
                      {formatQty(movement.qtyBase)} {baseLabel}
                    </td>
                    {canSeeCosts ? (
                      <td className="whitespace-nowrap px-3 py-3 text-right text-xs text-ink/50">
                        {formatMoney(movement.unitCostBaseCents, { decimals: 2 })}
                      </td>
                    ) : null}
                    {canSeeCosts ? (
                      <td className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold text-ink/60">
                        {movement.totalCostCents === 0 ? "—" : formatMoney(movement.totalCostCents)}
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap px-3 py-3 text-right text-xs text-ink/55">
                      {movement.balanceSacksClosed} <span className="text-ink/30">({formatQty(movement.balanceClosedBase)})</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold text-amber-800">
                      {formatQty(movement.balanceBulkBase)} {baseLabel}
                    </td>
                    <td className="whitespace-nowrap py-3 pl-3 text-right text-xs font-bold text-ink">
                      {formatQty(movement.balanceTotalBase)} {baseLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.movements.length > 120 ? (
              <p className="mt-3 text-center text-xs text-ink/35">Mostrando los 120 movimientos más recientes.</p>
            ) : null}
          </div>
        )}
      </Card>

      {!canSeeCosts ? (
        <p className="mt-4 flex items-start gap-2 rounded-2xl border border-ink/[0.06] bg-white/60 px-4 py-3 text-xs leading-relaxed text-ink/45">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Los costos y márgenes están disponibles para el dueño y el personal de bodega con permisos de inventario.
        </p>
      ) : null}

      {formOpen ? (
        <ProductFormModal
          onClose={() => setFormOpen(false)}
          product={current}
          presentations={data.presentations}
          categories={categories}
          canEditCost={canEditCost}
        />
      ) : null}
      <AdjustStockModal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        product={current}
        presentations={data.presentations}
      />
      <OpenSackModal
        open={openSackOpen}
        onClose={() => setOpenSackOpen(false)}
        product={current}
        presentations={data.presentations}
      />
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title="¿Eliminar este producto?"
        description="Se archivará para que no aparezca en el POS. El historial de kardex, ventas y compras se conserva intacto."
        confirmLabel="Sí, eliminar"
        tone="danger"
        loading={deleting}
      />
    </div>
  );
}
