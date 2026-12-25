"use client";

import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { openCashSession } from "@/lib/domain/cash";
import { errorMessage } from "@/lib/domain/errors";
import { formatMoney } from "@/lib/format";
import { currencyInputToCents } from "@/lib/utils";
import type { Actor, CashSession } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function OpenCashModal({
  open,
  onClose,
  actor,
  purpose,
  onOpened,
}: {
  open: boolean;
  onClose: () => void;
  actor: Actor | null;
  purpose: "open" | "checkout";
  onOpened: (session: CashSession) => void;
}) {
  const [baseInput, setBaseInput] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBaseInput("");
      setNotes("");
      setError(null);
      setSaving(false);
    }
  }, [open]);

  const baseCents = baseInput.trim() === "" ? 0 : currencyInputToCents(baseInput);

  const handleOpen = async () => {
    if (!actor || saving) return;
    if (baseCents === null || baseCents < 0) {
      setError("Ingresa un base de caja válido.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const session = await openCashSession({ openingFloatCents: baseCents, notes: notes.trim() || null }, actor);
      toast.success(`Caja ${session.number} abierta.`);
      onOpened(session);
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
      title="Abrir caja"
      description={
        purpose === "checkout"
          ? "Necesitas un turno abierto para cobrar. Ingresa el efectivo con el que inicias."
          : "Ingresa el efectivo con el que inicias el turno. Podrás contar y cerrar al final."
      }
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            className="flex-[1.3]"
            loading={saving}
            leftIcon={<Wallet className="h-4 w-4" aria-hidden />}
            onClick={() => void handleOpen()}
          >
            Abrir caja
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field
          label="Base de caja (efectivo inicial)"
          hint={
            baseCents !== null && baseCents > 0
              ? `Se registrará una base de ${formatMoney(baseCents)}.`
              : "Puedes abrir con base cero si no hay efectivo inicial."
          }
          error={error ?? undefined}
          required
        >
          <Input
            value={baseInput}
            onChange={(event) => setBaseInput(event.target.value.replace(/,/g, "."))}
            inputMode="decimal"
            placeholder="200000"
            autoComplete="off"
            autoFocus
          />
        </Field>
        <Field label="Observación (opcional)">
          <Input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Ej. Turno mañana"
            autoComplete="off"
          />
        </Field>
        <p className="rounded-2xl bg-stone-50 px-3.5 py-3 text-xs leading-relaxed text-ink/45">
          El cierre compara el efectivo contado con la base más las ventas en efectivo, ingresos y egresos del turno.
        </p>
      </div>
    </Modal>
  );
}
