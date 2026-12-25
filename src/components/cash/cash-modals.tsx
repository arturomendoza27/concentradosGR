"use client";

import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Lock } from "lucide-react";
import { addCashMovement, closeCashSession } from "@/lib/domain/cash";
import { errorMessage } from "@/lib/domain/errors";
import { formatMoney } from "@/lib/format";
import { currencyInputToCents } from "@/lib/utils";
import type { Actor, CashSession } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function CashMovementModal({
  open,
  onClose,
  session,
  type,
  actor,
}: {
  open: boolean;
  onClose: () => void;
  session: CashSession;
  type: "CASH_IN" | "CASH_OUT";
  actor: Actor | null;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setReason("");
    setError(null);
    setSaving(false);
  }, [open, type]);

  const handleSave = async () => {
    if (!actor || saving) return;
    const cents = currencyInputToCents(amount);
    if (cents === null || cents <= 0) {
      setError("Ingresa un valor mayor que cero.");
      return;
    }
    if (!reason.trim()) {
      setError("Escribe el motivo del movimiento.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await addCashMovement(
        { sessionId: session.id, type, amountCents: cents, reason: reason.trim() },
        actor,
      );
      toast.success(type === "CASH_IN" ? "Ingreso de caja registrado." : "Egreso de caja registrado.");
      onClose();
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const isIn = type === "CASH_IN";
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isIn ? "Registrar ingreso de efectivo" : "Registrar egreso de efectivo"}
      description={`Caja ${session.number}. Estos movimientos afectan el efectivo esperado al cerrar.`}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant={isIn ? "primary" : "danger"}
            className="flex-[1.2]"
            loading={saving}
            leftIcon={isIn ? <ArrowDownToLine className="h-4 w-4" aria-hidden /> : <ArrowUpFromLine className="h-4 w-4" aria-hidden />}
            onClick={() => void handleSave()}
          >
            {isIn ? "Registrar ingreso" : "Registrar egreso"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p> : null}
        <Field label="Valor" required>
          <Input
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/,/g, "."))}
            inputMode="decimal"
            placeholder="0"
            autoFocus
          />
        </Field>
        <Field label="Motivo" required hint={isIn ? "Ej. cambio de moneda, aporte del dueño." : "Ej. domicilio, compra menor, pago de servicio."}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Describe el movimiento…" />
        </Field>
      </div>
    </Modal>
  );
}

export function CloseCashModal({
  open,
  onClose,
  session,
  expectedCents,
  actor,
  onClosed,
}: {
  open: boolean;
  onClose: () => void;
  session: CashSession;
  expectedCents: number;
  actor: Actor | null;
  onClosed?: (closed: CashSession) => void;
}) {
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCounted("");
    setNotes("");
    setError(null);
    setSaving(false);
  }, [open, session.id]);

  const countedCents = currencyInputToCents(counted);
  const difference = countedCents === null ? null : countedCents - expectedCents;

  const handleClose = async () => {
    if (!actor || saving) return;
    if (countedCents === null || countedCents < 0) {
      setError("Ingresa el efectivo contado.");
      return;
    }
    if (difference !== null && difference !== 0 && !notes.trim()) {
      setError("Hay una diferencia en el conteo. Explica el motivo antes de cerrar.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const closed = await closeCashSession(
        { sessionId: session.id, countedCashCents: countedCents, notes: notes.trim() || null },
        actor,
      );
      toast.success(
        closed.differenceCents === 0
          ? "Caja cerrada sin diferencias."
          : `Caja cerrada con ${closed.differenceCents && closed.differenceCents > 0 ? "sobrante" : "faltante"} de ${formatMoney(Math.abs(closed.differenceCents ?? 0))}.`,
      );
      onClosed?.(closed);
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
      title="Cerrar caja"
      description={`${session.number}. Cuenta el efectivo físico antes de confirmar. La diferencia queda auditada.`}
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            className="flex-[1.2]"
            loading={saving}
            leftIcon={<Lock className="h-4 w-4" aria-hidden />}
            onClick={() => void handleClose()}
          >
            Cerrar turno
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? (
          <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">{error}</p>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-stone-50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Efectivo esperado</p>
            <p className="mt-1 font-display text-2xl font-semibold leading-none text-ink">{formatMoney(expectedCents)}</p>
            <p className="mt-1.5 text-[11px] text-ink/40">Base + movimientos del turno</p>
          </div>
          <div className="rounded-2xl bg-stone-50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Efectivo contado</p>
            <p className="mt-1 font-display text-2xl font-semibold leading-none text-ink">
              {countedCents === null ? "—" : formatMoney(countedCents)}
            </p>
            <p className="mt-1.5 text-[11px] text-ink/40">Suma física en caja</p>
          </div>
        </div>
        <Field label="Efectivo contado" required>
          <Input
            value={counted}
            onChange={(event) => setCounted(event.target.value.replace(/,/g, "."))}
            inputMode="decimal"
            placeholder="0"
            autoFocus
          />
        </Field>
        {difference !== null ? (
          <div
            className={`rounded-2xl px-4 py-3 text-sm font-semibold ${
              difference === 0 ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"
            }`}
          >
            {difference === 0
              ? "Conteo exacto: no hay diferencia."
              : difference > 0
                ? `Sobrante de ${formatMoney(difference)}. Explica el motivo para poder cerrar.`
                : `Faltante de ${formatMoney(Math.abs(difference))}. Explica el motivo para poder cerrar.`}
          </div>
        ) : null}
        <Field label={difference !== null && difference !== 0 ? "Explicación de la diferencia" : "Notas de cierre"}>
          <Textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder={difference !== null && difference !== 0 ? "Ej. se entregó cambio de más, error de conteo…" : "Opcional"}
            required={difference !== null && difference !== 0}
          />
        </Field>
      </div>
    </Modal>
  );
}
