"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { CalendarDays, MessageCircle, Plus, Save, Trash2, Truck, UserPlus } from "lucide-react";
import { db } from "@/lib/db/db";
import { createPurchaseOrder, sendPurchaseOrder } from "@/lib/domain/purchases";
import { errorMessage } from "@/lib/domain/errors";
import { dateInputToIso, newId } from "@/lib/domain/ids";
import { roundBase, roundMoney } from "@/lib/domain/money";
import { formatMoney, toDateInputValue } from "@/lib/format";
import { centsToInput, cn, currencyInputToCents, inputToNumber } from "@/lib/utils";
import type { Presentation, Product, Supplier } from "@/lib/domain/types";
import { can } from "@/lib/domain/permissions";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { BackLink, PageHeader } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { SupplierFormModal } from "@/components/purchases/supplier-form-modal";
import { PermissionDenied } from "@/components/auth/permission-denied";

interface OrderCatalog {
  suppliers: Supplier[];
  products: Product[];
  presentations: Presentation[];
}

interface LineState {
  key: string;
  productId: string;
  sackPresentationId: string;
  sacks: string;
  bulk: string;
  unitCost: string;
}

function defaultSackId(presentations: Presentation[], productId: string): string {
  const sacks = presentations.filter((presentation) => presentation.productId === productId && presentation.kind === "SACK" && presentation.active);
  return sacks.find((presentation) => presentation.isDefault)?.id ?? sacks[0]?.id ?? "";
}

function makeLine(data: OrderCatalog, productId?: string): LineState {
  const product = data.products.find((item) => item.id === productId) ?? data.products[0];
  return {
    key: newId(),
    productId: product?.id ?? "",
    sackPresentationId: product ? defaultSackId(data.presentations, product.id) : "",
    sacks: "0",
    bulk: "0",
    unitCost: product ? centsToInput(product.avgCostBaseCents) : "",
  };
}

function NewOrderForm() {
  const router = useRouter();
  const actor = useActor();
  const catalog = useLiveQuery<OrderCatalog>(async () => {
    const [suppliers, products, presentations] = await Promise.all([
      db.suppliers.filter((supplier) => supplier.active).toArray(),
      db.products.filter((product) => product.active && !product.deletedAt).toArray(),
      db.presentations.filter((presentation) => presentation.active).toArray(),
    ]);
    return {
      suppliers: suppliers.sort((a, b) => a.name.localeCompare(b.name, "es")),
      products: products.sort((a, b) => a.name.localeCompare(b.name, "es")),
      presentations: presentations.sort((a, b) => a.sortOrder - b.sortOrder),
    };
  }, []);

  const [supplierId, setSupplierId] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineState[]>([]);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [saving, setSaving] = useState<"draft" | "share" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initialized = useRef(false);

  useEffect(() => {
    if (!catalog || initialized.current) return;
    initialized.current = true;
    setSupplierId(catalog.suppliers[0]?.id ?? "");
    setLines(catalog.products.length > 0 ? [makeLine(catalog)] : []);
  }, [catalog]);

  const presentationsByProduct = useMemo(() => {
    const map = new Map<string, Presentation[]>();
    for (const presentation of catalog?.presentations ?? []) {
      const list = map.get(presentation.productId) ?? [];
      list.push(presentation);
      map.set(presentation.productId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
    return map;
  }, [catalog]);

  const lineViews = useMemo(() => {
    if (!catalog) return [];
    return lines.map((line) => {
      const product = catalog.products.find((item) => item.id === line.productId);
      const presentations = presentationsByProduct.get(line.productId) ?? [];
      const sackPresentation = presentations.find((presentation) => presentation.id === line.sackPresentationId);
      const sackFactor = sackPresentation?.factor ?? 0;
      const sacks = Math.max(0, Math.floor(inputToNumber(line.sacks) ?? 0));
      const bulk = Math.max(0, inputToNumber(line.bulk) ?? 0);
      const base = roundBase(sacks * sackFactor + bulk);
      const unitCostCents = currencyInputToCents(line.unitCost) ?? 0;
      return {
        line,
        product,
        presentations,
        sackPresentations: presentations.filter((presentation) => presentation.kind === "SACK"),
        sacks,
        bulk,
        base,
        unitCostCents,
        subtotalCents: roundMoney(base * unitCostCents),
      };
    });
  }, [lines, catalog, presentationsByProduct]);

  const totalCents = lineViews.reduce((sum, view) => sum + view.subtotalCents, 0);

  const updateLine = (key: string, patch: Partial<LineState>) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const addLine = () => {
    if (!catalog || catalog.products.length === 0) return;
    setLines((current) => [...current, makeLine(catalog)]);
  };

  const removeLine = (key: string) => {
    setLines((current) => current.filter((line) => line.key !== key));
  };

  const handleProductChange = (line: LineState, productId: string) => {
    if (!catalog) return;
    const product = catalog.products.find((item) => item.id === productId);
    updateLine(line.key, {
      productId,
      sackPresentationId: defaultSackId(catalog.presentations, productId),
      unitCost: product ? centsToInput(product.avgCostBaseCents) : line.unitCost,
      sacks: "0",
      bulk: "0",
    });
  };

  const validate = (): { ok: boolean; error?: string; payload?: Parameters<typeof createPurchaseOrder>[0] } => {
    if (!catalog) return { ok: false, error: "El catálogo aún está cargando." };
    if (!supplierId) return { ok: false, error: "Selecciona un proveedor." };
    if (lines.length === 0) return { ok: false, error: "Agrega al menos un producto." };
    const payloadLines = [];
    for (const [index, view] of lineViews.entries()) {
      if (!view.product) return { ok: false, error: `La línea ${index + 1} no tiene producto.` };
      if (view.sacks <= 0 && view.bulk <= 0) {
        return { ok: false, error: `La línea ${index + 1} (${view.product.name}) no tiene cantidades.` };
      }
      if (view.sacks > 0 && !view.line.sackPresentationId) {
        return { ok: false, error: `Selecciona la presentación de bulto para ${view.product.name}.` };
      }
      if (
        currencyInputToCents(view.line.unitCost) === null ||
        view.unitCostCents < 0 ||
        view.line.unitCost.trim() === ""
      ) {
        return { ok: false, error: `Ingresa un costo válido para ${view.product.name}.` };
      }
      payloadLines.push({
        productId: view.product.id,
        sackPresentationId: view.sacks > 0 ? view.line.sackPresentationId : null,
        sacks: view.sacks,
        bulkBase: roundBase(view.bulk),
        unitCostBaseCents: view.unitCostCents,
      });
    }
    return {
      ok: true,
      payload: {
        supplierId,
        expectedDate: dateInputToIso(expectedDate),
        notes: notes.trim() || null,
        lines: payloadLines,
      },
    };
  };

  const handleSave = async (mode: "draft" | "share") => {
    if (!actor || saving) return;
    setError(null);
    const validation = validate();
    if (!validation.ok || !validation.payload) {
      setError(validation.error ?? "Revisa el pedido.");
      toast.error(validation.error ?? "Revisa el pedido.");
      return;
    }
    setSaving(mode);
    try {
      const created = await createPurchaseOrder(validation.payload, actor);
      if (mode === "share") {
        await sendPurchaseOrder(created.order.id, actor);
        toast.success(`Pedido ${created.order.number} listo para compartir.`);
        router.push(`/pedidos/${created.order.id}?compartir=1`);
      } else {
        toast.success(`Pedido ${created.order.number} guardado como borrador.`);
        router.push(`/pedidos/${created.order.id}`);
      }
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
      setSaving(null);
    }
  };

  if (!catalog) {
    return (
      <div className="space-y-6">
        <div className="h-16 animate-pulse rounded-3xl bg-white/70" />
        <div className="grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
          <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
          <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
        </div>
      </div>
    );
  }

  return (
    <div>
      <BackLink href="/pedidos">Volver a pedidos</BackLink>
      <PageHeader
        eyebrow="Compras"
        title="Nuevo pedido"
        description="Agrega lo que necesitas, configura el costo por kilo y envía el pedido como una factura visual por WhatsApp."
      />

      <div className="grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
        <div className="space-y-4">
          {catalog.products.length === 0 ? (
            <Card className="p-6 text-center">
              <p className="text-sm text-ink/55">No hay productos activos para pedir.</p>
              <Link href="/inventario" className="mt-2 inline-flex text-sm font-bold text-forest-700 hover:underline">
                Crear productos
              </Link>
            </Card>
          ) : (
            lineViews.map((view, index) => (
              <Card key={view.line.key} className="p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Producto {index + 1}</p>
                  <button
                    type="button"
                    onClick={() => removeLine(view.line.key)}
                    aria-label="Quitar línea"
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-ink/30 transition hover:bg-red-50 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>

                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <Field label="Producto" className="sm:col-span-2">
                    <Select value={view.line.productId} onChange={(event) => handleProductChange(view.line, event.target.value)}>
                      {catalog.products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name} · {product.sku}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {view.sackPresentations.length > 0 ? (
                    <Field
                      label="Bultos"
                      hint={
                        view.sackPresentations.length > 0
                          ? `Presentación: ${view.line.sackPresentationId ? view.sackPresentations.find((item) => item.id === view.line.sackPresentationId)?.name ?? "—" : "sin bultos"}`
                          : undefined
                      }
                    >
                      <div className="grid grid-cols-[1fr_auto] gap-2">
                        <Input
                          value={view.line.sacks}
                          onChange={(event) => updateLine(view.line.key, { sacks: event.target.value.replace(/[^\d]/g, "") })}
                          inputMode="numeric"
                          placeholder="0"
                          aria-label="Cantidad de bultos"
                        />
                        <Select
                          value={view.line.sackPresentationId}
                          onChange={(event) => updateLine(view.line.key, { sackPresentationId: event.target.value })}
                          className="w-36"
                          aria-label="Presentación de bulto"
                        >
                          <option value="">Sin bultos</option>
                          {view.sackPresentations.map((presentation) => (
                            <option key={presentation.id} value={presentation.id}>
                              {presentation.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </Field>
                  ) : null}
                  <Field label={`Granel (${view.product?.baseUnit ?? "kg"})`} hint="Cantidad suelta en unidad base.">
                    <Input
                      value={view.line.bulk}
                      onChange={(event) => updateLine(view.line.key, { bulk: event.target.value.replace(/,/g, ".") })}
                      inputMode="decimal"
                      placeholder="0"
                    />
                  </Field>
                  <Field label={`Costo por ${view.product?.baseUnit ?? "kg"}`} hint="Se usa para el total estimado del pedido.">
                    <Input
                      value={view.line.unitCost}
                      onChange={(event) => updateLine(view.line.key, { unitCost: event.target.value.replace(/,/g, ".") })}
                      inputMode="decimal"
                      placeholder="0"
                    />
                  </Field>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-xs text-ink/45">
                  <span>
                    {view.sacks > 0 ? `${view.sacks} bulto(s) × ${view.sackPresentations.find((item) => item.id === view.line.sackPresentationId)?.factor ?? 0} ${view.product?.baseUnit ?? ""}` : null}
                    {view.sacks > 0 && view.bulk > 0 ? " + " : ""}
                    {view.bulk > 0 ? `${view.bulk.toLocaleString("es-CO")} ${view.product?.baseUnit ?? ""} a granel` : null}
                    {view.sacks === 0 && view.bulk === 0 ? "Sin cantidades" : ""}
                    {" · "}
                    {view.base.toLocaleString("es-CO")} {view.product?.baseUnit ?? "kg"} estimados
                  </span>
                  <span className="font-display text-lg font-semibold text-ink">{formatMoney(view.subtotalCents)}</span>
                </div>
              </Card>
            ))
          )}

          {catalog.products.length > 0 ? (
            <button
              type="button"
              onClick={addLine}
              className="inline-flex h-12 items-center gap-2 rounded-2xl border border-dashed border-ink/15 bg-white/50 px-4 text-sm font-semibold text-ink/55 transition hover:border-forest-700/30 hover:bg-white hover:text-forest-700"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Agregar otro producto
            </button>
          ) : null}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Datos del pedido" description="El proveedor y la fecha son opcionales para el borrador." />
            <div className="space-y-4 p-5 pt-3 sm:p-6 sm:pt-3">
              {error ? (
                <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">{error}</p>
              ) : null}
              <Field label="Proveedor" required>
                <div className="flex gap-2">
                  <Select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
                    <option value="">Selecciona un proveedor…</option>
                    {catalog.suppliers.map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    onClick={() => setSupplierOpen(true)}
                    aria-label="Agregar proveedor"
                    title="Agregar proveedor"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-ink/10 bg-white text-forest-700 transition hover:bg-forest-50"
                  >
                    <UserPlus className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              </Field>
              <Field label="Entrega estimada" hint="Opcional. Ayuda a priorizar la recepción.">
                <div className="relative">
                  <CalendarDays className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/30" aria-hidden />
                  <Input
                    type="date"
                    value={expectedDate}
                    min={toDateInputValue()}
                    onChange={(event) => setExpectedDate(event.target.value)}
                    className="pl-10"
                  />
                </div>
              </Field>
              <Field label="Notas para el proveedor">
                <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ej. entregar en bodega antes de las 11 a. m." />
              </Field>
            </div>
          </Card>

          <Card>
            <div className="p-5 sm:p-6">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Resumen</p>
              <div className="mt-3 flex items-end justify-between gap-3">
                <span className="text-sm text-ink/50">Total estimado</span>
                <span className="font-display text-3xl font-semibold leading-none tracking-tight text-forest-800">{formatMoney(totalCents)}</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink/40">
                El total es una estimación con el costo ingresado. El costo real se recalcula al recibir, usando los pesos reales.
              </p>
              <div className="mt-5 space-y-2">
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  loading={saving === "share"}
                  disabled={saving !== null || catalog.suppliers.length === 0}
                  leftIcon={<MessageCircle className="h-5 w-5" aria-hidden />}
                  onClick={() => void handleSave("share")}
                >
                  Guardar, enviar y compartir
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  fullWidth
                  loading={saving === "draft"}
                  disabled={saving !== null || catalog.suppliers.length === 0}
                  leftIcon={<Save className="h-4 w-4" aria-hidden />}
                  onClick={() => void handleSave("draft")}
                >
                  Guardar como borrador
                </Button>
              </div>
              {catalog.suppliers.length === 0 ? (
                <p className="mt-3 rounded-2xl bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900/80">
                  Necesitas crear un proveedor antes de guardar el pedido. Usa el botón + junto al selector.
                </p>
              ) : null}
            </div>
          </Card>

          <div className="rounded-3xl border border-forest-700/10 bg-forest-50/50 p-5">
            <p className="flex items-center gap-2 text-sm font-bold text-forest-900">
              <Truck className="h-4 w-4" aria-hidden />
              ¿Qué pasa después?
            </p>
            <ol className="mt-2 space-y-2 text-xs leading-relaxed text-ink/55">
              <li>1. El pedido queda como borrador o enviado.</li>
              <li>2. Se genera una imagen elegante para compartir por WhatsApp.</li>
              <li>3. Cuando llegue la mercancía, registras cantidades reales, dañados y productos no pedidos en Recepción CMR.</li>
            </ol>
          </div>
        </div>
      </div>

      {supplierOpen ? (
        <SupplierFormModal
          onClose={() => setSupplierOpen(false)}
          onCreated={(supplier) => setSupplierId(supplier.id)}
        />
      ) : null}
    </div>
  );
}

export default function NewOrderPage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  if (!can(user.role, "orders.manage")) {
    return <PermissionDenied title="Solo bodega o el dueño crean pedidos" />;
  }
  return <NewOrderForm />;
}
