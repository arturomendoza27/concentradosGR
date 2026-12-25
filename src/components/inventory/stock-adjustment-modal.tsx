"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, TriangleAlert } from "lucide-react";
import { adjustStock, openSacksManually } from "@/lib/domain/inventory";
import { baseUnitLabel } from "@/lib/domain/labels";
import { errorMessage } from "@/lib/domain/errors";
import { formatQty } from "@/lib/format";
import { inputToNumber } from "@/lib/utils";
import type { Presentation, Product } from "@/lib/domain/types";
import { useActor } from "@/lib/auth/use-actor";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

type MovementChoice = "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO" | "MERMA_GRANEL";

export function AdjustStockModal({
  open,
  onClose,
  product,
  presentations,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  product: Product;
  presentations: Presentation[];
  onSaved?: () => void;
}) {
  const actor = useActor();
  const sackPresentations = presentations.filter((presentation) => presentation.kind === "SACK" && presentation.active);
  const unitText = baseUnitLabel(product.baseUnit);
  const [mode, setMode] = useState<"BULK" | "SACK">("BULK");
  const [movement, setMovement] = useState<MovementChoice>("AJUSTE_POSITIVO");
  const [quantity, setQuantity] = useState("");
  const [presentationId, setPresentationId] = useState("");
  const [weight, setWeight] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode("BULK");
    setMovement("AJUSTE_POSITIVO");
    setQuantity("");
    setPresentationId("");
    setWeight(product.sackWeightNominal ? String(product.sackWeightNominal) : "");
    setReason("");
    setError(null);
    setSaving(false);
  }, [open, product]);

  const handleMode = (next: "BULK" | "SACK") => {
    setMode(next);
    setMovement("AJUSTE_POSITIVO");
    setQuantity("");
    setError(null);
    if (next === "SACK" && !presentationId && sackPresentations.length > 0) {
      setPresentationId(sackPresentations.find((item) => item.isDefault)?.id ?? sackPresentations[0].id);
    }
  };

  const selectedPresentation = sackPresentations.find((item) => item.id === presentationId);

  const handleSave = async () => {
    if (!actor || saving) return;
    setError(null);
    const qty = inputToNumber(quantity);
    if (qty === null || qty <= 0) {
      setError("Ingresa una cantidad mayor que cero.");
      return;
    }
    if (!reason.trim()) {
      setError("Escribe el motivo del ajuste.");
      return;
    }
    if (mode === "SACK") {
      if (!Number.isInteger(qty)) {
        setError("La cantidad de bultos debe ser un número entero.");
        return;
      }
      if (movement === "AJUSTE_POSITIVO" && !presentationId) {
        setError("Selecciona la presentación del bulto.");
        return;
      }
      if (movement === "AJUSTE_POSITIVO") {
        const weightValue = inputToNumber(weight);
        if (weightValue === null || weightValue <= 0) {
          setError("Ingresa el peso real por bulto.");
          return;
        }
      }
    }
    if (mode === "BULK" && !["AJUSTE_POSITIVO", "AJUSTE_NEGATIVO", "MERMA_GRANEL"].includes(movement)) {
      setError("Tipo de movimiento inválido.");
      return;
    }
    if (mode === "SACK" && movement === "MERMA_GRANEL") {
      setError("La merma se registra sobre granel. Para bultos usa un ajuste negativo.");
      return;
    }

    setSaving(true);
    try {
      await adjustStock(
        {
          productId: product.id,
          mode,
          movementType: movement,
          quantity: qty,
          presentationId: mode === "SACK" ? presentationId || null : null,
          weightPerSackBase: mode === "SACK" && movement === "AJUSTE_POSITIVO" ? inputToNumber(weight) : null,
          reason: reason.trim(),
        },
        actor,
      );
      toast.success("Ajuste registrado en el kardex.");
      onSaved?.();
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
      title="Ajustar inventario"
      description="Los ajustes y mermas afectan el kardex y la utilidad. El motivo queda auditado con tu usuario."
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
            leftIcon={<ArrowLeftRight className="h-4 w-4" aria-hidden />}
            onClick={() => void handleSave()}
          >
            Registrar ajuste
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? (
          <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>{error}</p>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleMode("BULK")}
            className={`rounded-2xl border-2 p-3 text-left transition ${
              mode === "BULK" ? "border-forest-700 bg-forest-50/60" : "border-transparent bg-stone-50 hover:border-ink/10"
            }`}
          >
            <p className="text-sm font-bold text-ink">Granel</p>
            <p className="mt-0.5 text-xs text-ink/45">
              {formatQty(product.stockBulkBase)} {unitText} disponibles
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleMode("SACK")}
            disabled={sackPresentations.length === 0}
            className={`rounded-2xl border-2 p-3 text-left transition disabled:opacity-45 ${
              mode === "SACK" ? "border-forest-700 bg-forest-50/60" : "border-transparent bg-stone-50 hover:border-ink/10"
            }`}
          >
            <p className="text-sm font-bold text-ink">Bultos cerrados</p>
            <p className="mt-0.5 text-xs text-ink/45">
              {product.stockSacksClosed} bulto{product.stockSacksClosed === 1 ? "" : "s"} disponibles
            </p>
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tipo de movimiento" required>
            <Select value={movement} onChange={(event) => setMovement(event.target.value as MovementChoice)}>
              <option value="AJUSTE_POSITIVO">Ajuste positivo (entrada)</option>
              <option value="AJUSTE_NEGATIVO">Ajuste negativo (salida)</option>
              {mode === "BULK" ? <option value="MERMA_GRANEL">Merma de granel</option> : null}
            </Select>
          </Field>
          <Field
            label={mode === "SACK" ? "Cantidad de bultos" : `Cantidad (${unitText})`}
            hint={mode === "SACK" ? "Entero. El ajuste negativo consume bultos FIFO." : undefined}
            required
          >
            <Input
              value={quantity}
              onChange={(event) => setQuantity(event.target.value.replace(/,/g, "."))}
              inputMode="decimal"
              placeholder={mode === "SACK" ? "1" : "0.000"}
            />
          </Field>
        </div>

        {mode === "SACK" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Presentación"
              hint={
                movement === "AJUSTE_NEGATIVO"
                  ? "Elige una presentación o deja FIFO para consumir la más antigua."
                  : "Los bultos nuevos quedarán con esta presentación."
              }
              required={movement === "AJUSTE_POSITIVO"}
            >
              <Select value={presentationId} onChange={(event) => setPresentationId(event.target.value)}>
                {movement === "AJUSTE_NEGATIVO" ? <option value="">Cualquiera (FIFO)</option> : null}
                {sackPresentations.map((presentation) => (
                  <option key={presentation.id} value={presentation.id}>
                    {presentation.name}
                  </option>
                ))}
              </Select>
            </Field>
            {movement === "AJUSTE_POSITIVO" ? (
              <Field label={`Peso real por bulto (${unitText})`} hint="Puede diferir del peso nominal.">
                <Input
                  value={weight}
                  onChange={(event) => setWeight(event.target.value.replace(/,/g, "."))}
                  inputMode="decimal"
                  placeholder={selectedPresentation ? String(selectedPresentation.factor) : "40"}
                />
              </Field>
            ) : null}
          </div>
        ) : null}

        <Field label="Motivo" hint="Ej. conteo físico, derrame, humedad, corrección de saldo inicial." required>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Describe qué pasó…" />
        </Field>

        <p className="rounded-2xl bg-stone-50 px-3.5 py-3 text-xs leading-relaxed text-ink/45">
          Las salidas usan el costo promedio ponderado vigente. La merma de granel se reporta como costo perdido.
          La apertura de bultos tiene su propia acción para no mezclarla con ajustes.
        </p>
      </div>
    </Modal>
  );
}

export function OpenSackModal({
  open,
  onClose,
  product,
  presentations,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  product: Product;
  presentations: Presentation[];
  onSaved?: () => void;
}) {
  const actor = useActor();
  const sackPresentations = presentations.filter((presentation) => presentation.kind === "SACK" && presentation.active);
  const [quantity, setQuantity] = useState("1");
  const [presentationId, setPresentationId] = useState("");
  const [reason, setReason] = useState("Apertura manual para venta a granel");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuantity("1");
    setPresentationId("");
    setReason("Apertura manual para venta a granel");
    setError(null);
    setSaving(false);
  }, [open]);

  const handleSave = async () => {
    if (!actor || saving) return;
    const qty = inputToNumber(quantity);
    if (qty === null || qty <= 0 || !Number.isInteger(qty)) {
      setError("La cantidad de bultos debe ser un entero mayor que cero.");
      return;
    }
    if (!reason.trim()) {
      setError("Escribe el motivo de la apertura.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await openSacksManually(
        { productId: product.id, presentationId: presentationId || null, quantity: qty, reason: reason.trim() },
        actor,
      );
      toast.success(`${qty} bulto(s) abiertos: +${formatQty(result.weightBase)} ${baseUnitLabel(product.baseUnit)} a granel.`);
      onSaved?.();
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
      title="Abrir bulto"
      description="Convierte bultos cerrados en granel. El stock total no cambia: solo su composición. Queda una fila APERTURA_BULTO en el kardex por cada bulto."
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button variant="amber" className="flex-[1.2]" loading={saving} onClick={() => void handleSave()}>
            Abrir bulto(s)
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cantidad de bultos" required>
            <Input value={quantity} onChange={(event) => setQuantity(event.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" />
          </Field>
          <Field label="Presentación" hint="Si no eliges, se abren los más antiguos primero.">
            <Select value={presentationId} onChange={(event) => setPresentationId(event.target.value)}>
              <option value="">Cualquiera (FIFO)</option>
              {sackPresentations.map((presentation) => (
                <option key={presentation.id} value={presentation.id}>
                  {presentation.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Motivo" required>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ej. venta a granel, bulto roto…" />
        </Field>
        <p className="rounded-2xl bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900/80">
          El kardex mostrará −1 bulto y +peso real a granel, con saldo total sin cambios. El costo promedio por kilo
          se mantiene.
        </p>
      </div>
    </Modal>
  );
}
