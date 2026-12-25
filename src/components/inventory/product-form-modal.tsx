"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { createProduct, updateProduct, type PresentationInput } from "@/lib/domain/inventory";
import { baseUnitLabel } from "@/lib/domain/labels";
import { errorMessage } from "@/lib/domain/errors";
import { priceFromMarkup, roundMoney } from "@/lib/domain/money";
import { formatMoney } from "@/lib/format";
import { centsToInput, cn, currencyInputToCents } from "@/lib/utils";
import type { BaseUnit, Category, Presentation, PresentationKind, Product } from "@/lib/domain/types";
import { useActor } from "@/lib/auth/use-actor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

interface PresentationRow {
  key: string;
  id?: string;
  kind: PresentationKind;
  name: string;
  factor: string;
  price: string;
  markup: string;
  isDefault: boolean;
  active: boolean;
  sortOrder: number;
}

function localKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function fromPresentation(presentation: Presentation): PresentationRow {
  return {
    key: presentation.id,
    id: presentation.id,
    kind: presentation.kind,
    name: presentation.name,
    factor: String(presentation.factor),
    price: centsToInput(presentation.salePriceCents),
    markup: presentation.markupPercent === null || presentation.markupPercent === undefined ? "" : String(Number(presentation.markupPercent.toFixed(2))),
    isDefault: presentation.isDefault,
    active: presentation.active,
    sortOrder: presentation.sortOrder,
  };
}

function newRow(kind: PresentationKind, sortOrder: number): PresentationRow {
  return {
    key: localKey(),
    kind,
    name: kind === "SACK" ? "" : "Granel",
    factor: kind === "SACK" ? "" : "1",
    price: "",
    markup: "",
    isDefault: true,
    active: true,
    sortOrder,
  };
}

function initialRows(presentations: Presentation[]): PresentationRow[] {
  if (presentations.length > 0) {
    return [...presentations].sort((a, b) => a.sortOrder - b.sortOrder).map(fromPresentation);
  }
  return [
    {
      key: localKey(),
      kind: "SACK",
      name: "Bulto 40 kg",
      factor: "40",
      price: "",
      markup: "",
      isDefault: true,
      active: true,
      sortOrder: 0,
    },
    {
      key: localKey(),
      kind: "BULK",
      name: "Granel kg",
      factor: "1",
      price: "",
      markup: "",
      isDefault: true,
      active: true,
      sortOrder: 1,
    },
  ];
}

export function ProductFormModal({
  onClose,
  product,
  presentations,
  categories,
  canEditCost,
  onSaved,
}: {
  onClose: () => void;
  product: Product | null;
  presentations: Presentation[];
  categories: Category[];
  canEditCost: boolean;
  onSaved?: (product: Product) => void;
}) {
  const actor = useActor();
  const [name, setName] = useState(product?.name ?? "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [barcode, setBarcode] = useState(product?.barcode ?? "");
  const [location, setLocation] = useState(product?.location ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? "");
  const [baseUnit, setBaseUnit] = useState<BaseUnit>(product?.baseUnit ?? "kg");
  const [minStock, setMinStock] = useState(product ? String(product.minStockBase) : "0");
  const [cost, setCost] = useState(product ? centsToInput(product.avgCostBaseCents) : "");
  const [rows, setRows] = useState<PresentationRow[]>(() => initialRows(presentations));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const costCents = currencyInputToCents(cost) ?? 0;
  const unitText = baseUnitLabel(baseUnit);

  const updateRow = (key: string, patch: Partial<PresentationRow>) => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const recomputeForMarkup = (row: PresentationRow, nextMarkup: string, nextFactor: string, nextCostCents: number): string => {
    if (nextMarkup.trim() === "") return row.price;
    const markup = Number(nextMarkup);
    const factor = Number(nextFactor);
    if (!Number.isFinite(markup) || !Number.isFinite(factor) || factor <= 0) return row.price;
    return centsToInput(priceFromMarkup(nextCostCents, factor, markup));
  };

  const handleMarkup = (row: PresentationRow, value: string) => {
    const recomputed = recomputeForMarkup(row, value, row.factor, costCents);
    updateRow(row.key, { markup: value, price: recomputed });
  };

  const handleFactor = (row: PresentationRow, value: string) => {
    const recomputed = recomputeForMarkup(row, row.markup, value, costCents);
    updateRow(row.key, { factor: value, price: row.markup.trim() === "" ? row.price : recomputed });
  };

  const handleCost = (value: string) => {
    setCost(value);
    const cents = currencyInputToCents(value) ?? 0;
    setRows((current) =>
      current.map((row) =>
        row.markup.trim() === ""
          ? row
          : { ...row, price: recomputeForMarkup(row, row.markup, row.factor, cents) },
      ),
    );
  };

  const addRow = (kind: PresentationKind) => {
    setRows((current) => [...current, newRow(kind, current.length)]);
  };

  const removeRow = (key: string) => {
    setRows((current) => current.filter((row) => row.key !== key));
  };

  const handleSave = async () => {
    if (!actor || saving) return;
    setError(null);
    if (!name.trim()) {
      setError("El nombre del producto es obligatorio.");
      return;
    }
    if (!sku.trim()) {
      setError("El SKU es obligatorio.");
      return;
    }
    if (!categoryId) {
      setError("Selecciona una categoría.");
      return;
    }
    if (cost.trim() === "" || currencyInputToCents(cost) === null || (currencyInputToCents(cost) ?? -1) < 0) {
      setError("Ingresa un costo promedio válido.");
      return;
    }
    const activeRows = rows.filter((row) => row.active);
    if (activeRows.length === 0) {
      setError("Debe quedar al menos una presentación activa.");
      return;
    }
    if (rows.some((row) => Number(row.factor) <= 0 || !Number.isFinite(Number(row.factor)))) {
      setError("Todos los factores de conversión deben ser mayores que cero.");
      return;
    }
    for (const row of activeRows) {
      if (!row.name.trim()) {
        setError("Cada presentación activa necesita un nombre.");
        return;
      }
      if (row.markup.trim() !== "" && !Number.isFinite(Number(row.markup))) {
        setError(`El margen de "${row.name}" no es válido.`);
        return;
      }
      if (row.markup.trim() === "" && (row.price.trim() === "" || currencyInputToCents(row.price) === null)) {
        setError(`Ingresa el precio de venta de "${row.name}".`);
        return;
      }
    }

    const payloadPresentations: PresentationInput[] = rows.map((row, index) => {
      const factor = Number(row.factor);
      const costForPrice = product && !canEditCost ? product.avgCostBaseCents : costCents;
      const hasMarkup = row.markup.trim() !== "";
      const markup = hasMarkup ? Number(row.markup) : null;
      const priceCents = hasMarkup && markup !== null
        ? priceFromMarkup(costForPrice, factor, markup)
        : currencyInputToCents(row.price) ?? 0;
      return {
        id: row.id,
        kind: row.kind,
        name: row.name.trim() || (row.kind === "SACK" ? "Bulto" : "Granel"),
        factor,
        salePriceCents: roundMoney(Math.max(0, priceCents)),
        markupPercent: markup,
        isDefault: row.isDefault,
        active: row.active,
        sortOrder: index,
      };
    });

    setSaving(true);
    try {
      let saved: Product;
      if (product) {
        saved = await updateProduct(
          {
            id: product.id,
            name: name.trim(),
            sku: sku.trim().toUpperCase(),
            barcode: barcode.trim() || null,
            categoryId,
            location: location.trim() || null,
            baseUnit,
            minStockBase: Math.max(0, Number(minStock) || 0),
            avgCostBaseCents: canEditCost ? costCents : undefined,
            presentations: payloadPresentations,
          },
          actor,
        );
        toast.success("Producto actualizado.");
      } else {
        saved = await createProduct(
          {
            name: name.trim(),
            sku: sku.trim().toUpperCase(),
            barcode: barcode.trim() || null,
            categoryId,
            location: location.trim() || null,
            baseUnit,
            minStockBase: Math.max(0, Number(minStock) || 0),
            avgCostBaseCents: costCents,
            presentations: payloadPresentations,
          },
          actor,
        );
        toast.success("Producto creado. Ya puedes cargarle inventario.");
      }
      onSaved?.(saved);
      onClose();
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={product ? "Editar producto" : "Nuevo producto"}
      description={
        product
          ? "El costo promedio se calcula con el kardex. Los precios de venta se pueden ajustar por margen o manualmente."
          : "Define la unidad base, su costo y las presentaciones con las que vendes. Podrás cargar stock después."
      }
      size="lg"
      footer={
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="md" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button variant="primary" size="md" className="flex-[1.5]" loading={saving} onClick={() => void handleSave()}>
            {product ? "Guardar cambios" : "Crear producto"}
          </Button>
        </div>
      }
    >
      {error ? (
        <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">
          {error}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nombre del producto" required className="sm:col-span-2">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Concentrado Engorde 40 kg" />
        </Field>
        <Field label="SKU" required>
          <Input value={sku} onChange={(event) => setSku(event.target.value)} placeholder="CONC-ENG-40" />
        </Field>
        <Field label="Código de barras" hint="Opcional. Se usa para escanear con lector o cámara.">
          <Input value={barcode} onChange={(event) => setBarcode(event.target.value)} placeholder="770..." inputMode="numeric" />
        </Field>
        <Field label="Ubicación en la tienda" hint="Pasillo, estante, bodega o estiba.">
          <Input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Ej. Bodega A · Estiba 2" />
        </Field>
        <Field label="Categoría" required>
          <Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">Selecciona…</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Unidad base de inventario" hint="El kardex y el costo se llevan en esta unidad.">
          <Select value={baseUnit} onChange={(event) => setBaseUnit(event.target.value as BaseUnit)}>
            <option value="kg">Kilogramo (kg)</option>
            <option value="lb">Libra (lb)</option>
            <option value="unit">Unidad</option>
          </Select>
        </Field>
        <Field
          label={`Costo promedio por ${unitText}`}
          hint={canEditCost ? "Costo de compra. Se usa para calcular el precio por margen." : "Calculado por el kardex. Solo cambia con recepciones."}
        >
          <Input
            value={cost}
            onChange={(event) => handleCost(event.target.value.replace(/,/g, "."))}
            inputMode="decimal"
            placeholder="0"
            disabled={!canEditCost}
          />
        </Field>
        <Field label={`Stock mínimo (${unitText})`} hint="Se compara con el stock total (bultos + granel) para las alertas.">
          <Input value={minStock} onChange={(event) => setMinStock(event.target.value)} inputMode="decimal" placeholder="0" />
        </Field>
      </div>

      <div className="mt-6 flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-ink">Presentaciones de venta</p>
          <p className="mt-0.5 text-xs text-ink/45">Un bulto se vende por unidad; el granel se vende por peso o unidad base.</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => addRow("SACK")}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-forest-700/20 bg-white px-3 text-xs font-bold text-forest-700 transition hover:bg-forest-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Bulto
          </button>
          <button
            type="button"
            onClick={() => addRow("BULK")}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-amber-300/60 bg-amber-50 px-3 text-xs font-bold text-amber-900 transition hover:bg-amber-100"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Granel
          </button>
        </div>
      </div>

      <div className="mt-3 space-y-3">
        {rows.map((row) => {
          const factor = Number(row.factor) || 0;
          const rowCost = costCents * factor;
          const priceFromMarkupPreview =
            row.markup.trim() !== "" && row.price !== "" ? currencyInputToCents(row.price) : null;
          const isSack = row.kind === "SACK";
          return (
            <div
              key={row.key}
              className={cn(
                "rounded-2xl border p-3.5",
                row.active ? (isSack ? "border-forest-700/10 bg-forest-50/35" : "border-amber-300/35 bg-amber-50/35") : "border-ink/[0.06] bg-stone-50 opacity-75",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                {row.id ? (
                  <Badge tone={isSack ? "forest" : "amber"}>{isSack ? "Bulto" : "Granel"}</Badge>
                ) : (
                  <Select
                    value={row.kind}
                    onChange={(event) => updateRow(row.key, { kind: event.target.value as PresentationKind })}
                    className="h-9 w-28 rounded-xl text-xs"
                    aria-label="Tipo de presentación"
                  >
                    <option value="SACK">Bulto</option>
                    <option value="BULK">Granel</option>
                  </Select>
                )}
                <span className="ml-auto text-[11px] font-semibold text-ink/35">
                  Costo de la presentación: {formatMoney(rowCost)}
                </span>
                {!row.id ? (
                  <button
                    type="button"
                    onClick={() => removeRow(row.key)}
                    aria-label="Quitar presentación"
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-ink/30 transition hover:bg-red-50 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                ) : null}
              </div>

              <div className="mt-2 grid gap-2 sm:grid-cols-12">
                <Field label="Nombre" className="sm:col-span-4">
                  <Input
                    value={row.name}
                    onChange={(event) => updateRow(row.key, { name: event.target.value })}
                    placeholder={isSack ? "Bulto 40 kg" : "Granel kg"}
                    className="h-11 rounded-xl text-sm"
                  />
                </Field>
                <Field label={`Factor (${unitText})`} className="sm:col-span-2">
                  <Input
                    value={row.factor}
                    onChange={(event) => handleFactor(row, event.target.value.replace(/,/g, "."))}
                    inputMode="decimal"
                    placeholder={isSack ? "40" : "1"}
                    className="h-11 rounded-xl text-sm"
                  />
                </Field>
                <Field label="Precio venta" className="sm:col-span-3">
                  <Input
                    value={row.price}
                    onChange={(event) => updateRow(row.key, { price: event.target.value.replace(/,/g, "."), markup: "" })}
                    inputMode="decimal"
                    placeholder="0"
                    className="h-11 rounded-xl text-sm font-semibold"
                  />
                </Field>
                <Field label="Margen %" hint="sobre costo" className="sm:col-span-3">
                  <Input
                    value={row.markup}
                    onChange={(event) => handleMarkup(row, event.target.value.replace(/,/g, "."))}
                    inputMode="decimal"
                    placeholder="Manual"
                    className="h-11 rounded-xl text-sm"
                  />
                </Field>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold text-ink/50">
                <label className="inline-flex min-h-[32px] cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={row.isDefault}
                    onChange={(event) => updateRow(row.key, { isDefault: event.target.checked })}
                    className="h-4 w-4 accent-forest-700"
                  />
                  Predeterminada{isSack ? " para bulto" : " para granel"}
                </label>
                <label className="inline-flex min-h-[32px] cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={row.active}
                    onChange={(event) => updateRow(row.key, { active: event.target.checked })}
                    className="h-4 w-4 accent-forest-700"
                  />
                  Activa para vender
                </label>
                {priceFromMarkupPreview !== null && !isSack ? (
                  <span className="ml-auto text-[11px] font-medium text-ink/35">Se recalcula con el margen</span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
