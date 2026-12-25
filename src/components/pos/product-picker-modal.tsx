"use client";

import { useEffect, useState } from "react";
import { Check, Delete, Minus, Package, Plus, Scale, ShoppingCart } from "lucide-react";
import { previewSalePlan } from "@/lib/domain/sales";
import { baseUnitLabel, presentationUnitLabel } from "@/lib/domain/labels";
import { formatMoney, formatQty } from "@/lib/format";
import type { CartPlan, Presentation, Product, SaleLineDraft } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

function parseQuantity(raw: string, integer: boolean): number | null {
  if (!raw || raw === ".") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (integer && !Number.isInteger(value)) return null;
  return value;
}

function cleanRaw(next: string): string {
  let value = next.replace(/,/g, ".").replace(/[^\d.]/g, "");
  const firstDot = value.indexOf(".");
  if (firstDot >= 0) {
    value = `${value.slice(0, firstDot + 1)}${value.slice(firstDot + 1).replace(/\./g, "")}`;
  }
  return value.slice(0, 9);
}

function mergeCandidate(
  cart: SaleLineDraft[],
  productId: string,
  presentationId: string,
  quantity: number,
  editingIndex: number | null,
): SaleLineDraft[] {
  const line = { productId, presentationId, quantity };
  if (editingIndex !== null) {
    return cart.map((item, index) => (index === editingIndex ? line : item));
  }
  const existing = cart.findIndex((item) => item.productId === productId && item.presentationId === presentationId);
  if (existing >= 0) {
    return cart.map((item, index) => (index === existing ? { ...item, quantity: item.quantity + quantity } : item));
  }
  return [...cart, line];
}

export function ProductPickerModal({
  open,
  onClose,
  product,
  presentations,
  sackCounts,
  cart,
  editingIndex,
  initialPresentationId,
  initialQuantity,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  product: Product | null;
  presentations: Presentation[];
  sackCounts: Record<string, number>;
  cart: SaleLineDraft[];
  editingIndex: number | null;
  initialPresentationId?: string | null;
  initialQuantity?: number | null;
  onConfirm: (presentation: Presentation, quantity: number) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qtyInput, setQtyInput] = useState("1");
  const [preview, setPreview] = useState<CartPlan | null>(null);

  useEffect(() => {
    if (!open || !product) return;
    const initial =
      (initialPresentationId && presentations.find((item) => item.id === initialPresentationId)) ||
      presentations.find((item) => item.isDefault) ||
      presentations[0] ||
      null;
    setSelectedId(initial?.id ?? null);
    setQtyInput(String(initialQuantity ?? 1));
    setPreview(null);
  }, [open, product?.id, initialPresentationId, initialQuantity, presentations]);

  const selected = presentations.find((item) => item.id === selectedId) ?? null;
  const quantity = selected ? parseQuantity(qtyInput, selected.kind === "SACK") : null;
  const isEditing = editingIndex !== null;

  useEffect(() => {
    if (!open || !product || !selected || quantity === null) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const candidate = mergeCandidate(cart, product.id, selected.id, quantity, editingIndex);
      previewSalePlan(candidate)
        .then((result) => {
          if (!cancelled) setPreview(result);
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, product, selected, quantity, cart, editingIndex]);

  if (!product) return null;

  const baseUnitText = baseUnitLabel(product.baseUnit);
  const unitLabel = selected
    ? presentationUnitLabel(selected.kind, selected.name, product.baseUnit)
    : baseUnitText;
  const availableSacks = selected && selected.kind === "SACK" ? sackCounts[selected.id] ?? 0 : null;
  const lineTotal = selected && quantity !== null ? Math.round(quantity * selected.salePriceCents) : 0;

  const pressKey = (key: string) => {
    if (!selected || selected.kind !== "BULK") return;
    if (key === "backspace") {
      setQtyInput((current) => current.slice(0, -1));
      return;
    }
    if (key === "." && qtyInput.includes(".")) return;
    if (key === "." && qtyInput === "") {
      setQtyInput("0.");
      return;
    }
    setQtyInput((current) => {
      if (current === "0" && key !== "." && key !== "backspace") return key;
      return cleanRaw(current + key);
    });
  };

  const setBulkQuantity = (value: string) => {
    setQtyInput(value);
  };

  const setSackQuantity = (next: number) => {
    if (next < 0) return;
    setQtyInput(String(next));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={product.name}
      description={`${product.sku}${product.barcode ? ` · ${product.barcode}` : ""}`}
      size="md"
      footer={
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="md" onClick={onClose} className="flex-1">
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="md"
            className="flex-[1.4]"
            disabled={!preview?.valid || quantity === null}
            leftIcon={isEditing ? <Check className="h-4 w-4" aria-hidden /> : <ShoppingCart className="h-4 w-4" aria-hidden />}
            onClick={() => {
              if (!selected || quantity === null) return;
              onConfirm(selected, quantity);
            }}
          >
            {isEditing ? "Actualizar" : "Agregar"} · {formatMoney(lineTotal)}
          </Button>
        </div>
      }
    >
      <div className="rounded-2xl bg-stone-50 px-4 py-3 text-xs leading-relaxed text-ink/55">
        <span className="font-semibold text-ink/75">Stock actual:</span> {product.stockSacksClosed} bulto(s) cerrado(s) ·{" "}
        {formatQty(product.stockClosedBase)} {baseUnitText} en bultos · {formatQty(product.stockBulkBase)} {baseUnitText} a granel.
      </div>

      <div className="mt-4 space-y-2">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Elige la presentación</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {presentations.map((presentation) => {
            const active = presentation.id === selectedId;
            const isSack = presentation.kind === "SACK";
            const sacksAvailable = sackCounts[presentation.id] ?? 0;
            const soldOutSack = isSack && sacksAvailable <= 0;
            return (
              <button
                key={presentation.id}
                type="button"
                disabled={soldOutSack}
                onClick={() => {
                  setSelectedId(presentation.id);
                  setQtyInput("1");
                }}
                className={cn(
                  "rounded-2xl border-2 p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-40",
                  active
                    ? "border-forest-700 bg-forest-50/70 shadow-sm"
                    : "border-transparent bg-stone-50 hover:border-ink/10 hover:bg-white",
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-ink/40">
                    {isSack ? <Package className="h-3.5 w-3.5" aria-hidden /> : <Scale className="h-3.5 w-3.5" aria-hidden />}
                    {isSack ? "Bulto" : "Granel"}
                  </span>
                  {soldOutSack ? <Badge tone="neutral">Sin bultos</Badge> : null}
                  {active ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-forest-700 text-white">
                      <Check className="h-3 w-3" aria-hidden />
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block text-sm font-bold text-ink">{presentation.name}</span>
                <span className="mt-0.5 block text-sm font-semibold text-forest-700">
                  {formatMoney(presentation.salePriceCents)}{" "}
                  <span className="text-xs font-medium text-ink/40">
                    / {presentationUnitLabel(presentation.kind, presentation.name, product.baseUnit)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {selected ? (
        <div className="mt-5">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">
                {selected.kind === "SACK" ? "Cantidad de bultos" : `Cantidad a granel (${unitLabel})`}
              </p>
              {selected.kind === "SACK" ? (
                <p className="mt-1 text-xs text-ink/45">
                  {availableSacks} bulto(s) disponibles de esta presentación.
                </p>
              ) : (
                <p className="mt-1 text-xs text-ink/45">
                  Puedes vender fracciones. Si no alcanza el granel y hay bultos cerrados, se te pedirá abrir uno.
                </p>
              )}
            </div>
            <p className="shrink-0 text-right">
              <span className="block font-display text-2xl font-semibold leading-none text-ink">{formatMoney(lineTotal)}</span>
              <span className="mt-1 block text-[11px] text-ink/40">subtotal de la línea</span>
            </p>
          </div>

          {selected.kind === "SACK" ? (
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                aria-label="Quitar un bulto"
                onClick={() => setSackQuantity(Math.max(0, (Number(qtyInput) || 0) - 1))}
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-ink/10 bg-white text-ink transition hover:bg-stone-50 active:scale-95"
              >
                <Minus className="h-5 w-5" aria-hidden />
              </button>
              <input
                value={qtyInput}
                onChange={(event) => setQtyInput(cleanRaw(event.target.value).replace(".", ""))}
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label="Cantidad de bultos"
                className="h-14 min-w-0 flex-1 rounded-2xl border border-ink/10 bg-white text-center text-2xl font-bold text-ink outline-none focus:border-forest-600 focus:ring-4 focus:ring-forest-700/10"
              />
              <button
                type="button"
                aria-label="Agregar un bulto"
                onClick={() => setSackQuantity((Number(qtyInput) || 0) + 1)}
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-forest-700 text-white transition hover:bg-forest-800 active:scale-95"
              >
                <Plus className="h-5 w-5" aria-hidden />
              </button>
            </div>
          ) : (
            <>
              <div className="mt-3 flex items-center justify-between rounded-2xl border border-ink/10 bg-white px-4 py-3">
                <span className="text-sm font-semibold text-ink/50">Cantidad</span>
                <span className="font-display text-3xl font-semibold leading-none text-ink">
                  {qtyInput || "0"} <span className="text-base font-medium text-ink/40">{unitLabel}</span>
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                {["0.5", "1", "2", "5"].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setBulkQuantity(value)}
                    className="h-11 flex-1 rounded-xl bg-amber-50 text-xs font-bold text-amber-900 transition hover:bg-amber-100"
                  >
                    {value} {unitLabel}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "backspace"].map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={key === "backspace" ? "Borrar" : key === "." ? "Punto decimal" : key}
                    onClick={() => pressKey(key)}
                    className="flex h-14 items-center justify-center rounded-2xl bg-stone-100 text-xl font-bold text-ink transition hover:bg-stone-200 active:scale-95"
                  >
                    {key === "backspace" ? <Delete className="h-5 w-5" aria-hidden /> : key}
                  </button>
                ))}
              </div>
            </>
          )}

          {preview ? (
            <div className="mt-4">
              {!preview.valid ? (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700">
                  {preview.errors[0]}
                </div>
              ) : preview.needsOpenSacks ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900">
                  <span className="font-bold">Atención:</span> al cobrar se abrirá {preview.opens.length} bulto
                  {preview.opens.length === 1 ? "" : "s"} para cubrir el granel. Te pediremos confirmación antes de
                  cerrar la venta.
                  <ul className="mt-2 space-y-1 text-xs">
                    {preview.opens.map((open) => (
                      <li key={open.lotId} className="flex items-center justify-between gap-3">
                        <span>{open.productName} · {open.presentationName}</span>
                        <span className="font-semibold">{formatQty(open.weightBase)} {baseUnitText}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : preview.valid ? (
                <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
                  <Check className="h-4 w-4 shrink-0" aria-hidden />
                  Disponible para vender ahora.
                </div>
              ) : null}
            </div>
          ) : quantity !== null ? (
            <p className="mt-3 text-xs text-ink/40">Validando disponibilidad…</p>
          ) : (
            <p className="mt-3 text-xs text-danger">Ingresa una cantidad mayor que cero.</p>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
