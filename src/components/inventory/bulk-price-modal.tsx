"use client";

import { useState } from "react";
import { Percent } from "lucide-react";
import { bulkUpdatePrices } from "@/lib/domain/inventory";
import { errorMessage } from "@/lib/domain/errors";
import type { Category, PresentationKind } from "@/lib/domain/types";
import { useActor } from "@/lib/auth/use-actor";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function BulkPriceModal({
  open,
  onClose,
  categories,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
}) {
  const actor = useActor();
  const [categoryId, setCategoryId] = useState("all");
  const [kind, setKind] = useState<"all" | PresentationKind>("all");
  const [mode, setMode] = useState<"SET_MARKUP" | "ADJUST_PERCENT">("SET_MARKUP");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!actor || saving) return;
    const parsed = Number(value.replace(",", "."));
    if (!Number.isFinite(parsed)) {
      setError("Ingresa un porcentaje válido.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await bulkUpdatePrices(
        {
          categoryId: categoryId === "all" ? null : categoryId,
          kind: kind === "all" ? null : kind,
          mode,
          value: parsed,
        },
        actor,
      );
      toast.success(`${result.updated} presentación(es) actualizadas${result.skipped ? `; ${result.skipped} omitidas por no tener costo` : ""}.`);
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
      open={open}
      onClose={onClose}
      title="Actualizar precios en masa"
      description="Cambia el precio de varias presentaciones a la vez. Los precios por bulto y por granel se pueden tratar por separado."
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            className="flex-[1.3]"
            loading={saving}
            leftIcon={<Percent className="h-4 w-4" aria-hidden />}
            onClick={() => void handleSave()}
          >
            Aplicar cambio
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? (
          <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Categoría">
            <Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              <option value="all">Todas las categorías</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Tipo de presentación">
            <Select value={kind} onChange={(event) => setKind(event.target.value as "all" | PresentationKind)}>
              <option value="all">Bultos y granel</option>
              <option value="SACK">Solo bultos</option>
              <option value="BULK">Solo granel</option>
            </Select>
          </Field>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Tipo de cambio</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setMode("SET_MARKUP")}
              className={`rounded-2xl border-2 p-3.5 text-left transition ${
                mode === "SET_MARKUP" ? "border-forest-700 bg-forest-50/60" : "border-transparent bg-stone-50 hover:border-ink/10"
              }`}
            >
              <p className="text-sm font-bold text-ink">Fijar margen</p>
              <p className="mt-1 text-xs leading-relaxed text-ink/45">
                Precio = costo promedio × factor × (1 + margen). Usa el costo del kardex.
              </p>
            </button>
            <button
              type="button"
              onClick={() => setMode("ADJUST_PERCENT")}
              className={`rounded-2xl border-2 p-3.5 text-left transition ${
                mode === "ADJUST_PERCENT" ? "border-forest-700 bg-forest-50/60" : "border-transparent bg-stone-50 hover:border-ink/10"
              }`}
            >
              <p className="text-sm font-bold text-ink">Ajustar precio actual</p>
              <p className="mt-1 text-xs leading-relaxed text-ink/45">
                Sube o baja el precio actual en un porcentaje. Usa negativo para bajar.
              </p>
            </button>
          </div>
        </div>
        <Field
          label={mode === "SET_MARKUP" ? "Margen sobre costo (%)" : "Variación del precio (%)"}
          hint={
            mode === "SET_MARKUP"
              ? "Ej. 25 significa precio = costo × 1,25. Se omiten productos sin costo promedio."
              : "Ej. 10 sube 10 %; -5 baja 5 %."
          }
          required
        >
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value.replace(/,/g, "."))}
            inputMode="decimal"
            placeholder={mode === "SET_MARKUP" ? "25" : "10"}
          />
        </Field>
        <p className="rounded-2xl bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900/80">
          El cambio de precios queda auditado con tu usuario. No modifica costos ni inventario.
        </p>
      </div>
    </Modal>
  );
}
