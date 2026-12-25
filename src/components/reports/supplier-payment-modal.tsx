"use client";

import { useEffect, useState } from "react";
import { CircleDollarSign } from "lucide-react";
import { registerSupplierPayment } from "@/lib/domain/purchases";
import { errorMessage } from "@/lib/domain/errors";
import { formatMoney } from "@/lib/format";
import { centsToInput, currencyInputToCents } from "@/lib/utils";
import type { Actor, SupplierInvoice } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function SupplierPaymentModal({
  open,
  onClose,
  invoice,
  actor,
}: {
  open: boolean;
  onClose: () => void;
  invoice: SupplierInvoice | null;
  actor: Actor | null;
}) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"TRANSFER" | "CASH">("TRANSFER");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !invoice) return;
    const balance = invoice.totalCents - invoice.paidCents;
    setAmount(centsToInput(balance));
    setMethod("TRANSFER");
    setReference("");
    setError(null);
    setSaving(false);
  }, [open, invoice]);

  if (!invoice) return null;
  const balance = invoice.totalCents - invoice.paidCents;
  const amountCents = currencyInputToCents(amount);

  const handleSave = async () => {
    if (!actor || saving) return;
    if (amountCents === null || amountCents <= 0) {
      setError("Ingresa un valor mayor que cero.");
      return;
    }
    if (amountCents > balance) {
      setError("El pago no puede superar el saldo pendiente.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await registerSupplierPayment(
        invoice.id,
        { amountCents, method, reference: reference.trim() || null },
        actor,
      );
      toast.success("Pago registrado. La cuenta por pagar se actualizó.");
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
      title="Registrar pago a proveedor"
      description={`Factura ${invoice.number} · ${invoice.supplierName} · saldo ${formatMoney(balance)}`}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            className="flex-[1.2]"
            loading={saving}
            leftIcon={<CircleDollarSign className="h-4 w-4" aria-hidden />}
            onClick={() => void handleSave()}
          >
            Registrar pago
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p> : null}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-stone-50 p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Total factura</p>
            <p className="mt-1 font-semibold text-ink">{formatMoney(invoice.totalCents)}</p>
          </div>
          <div className="rounded-2xl bg-amber-50 p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-amber-800/60">Saldo</p>
            <p className="mt-1 font-semibold text-amber-950">{formatMoney(balance)}</p>
          </div>
        </div>
        <Field label="Valor a pagar" required>
          <Input value={amount} onChange={(event) => setAmount(event.target.value.replace(/,/g, "."))} inputMode="decimal" />
        </Field>
        <Field label="Medio de pago">
          <Select value={method} onChange={(event) => setMethod(event.target.value as "TRANSFER" | "CASH")}>
            <option value="TRANSFER">Transferencia</option>
            <option value="CASH">Efectivo (sale de la caja abierta)</option>
          </Select>
        </Field>
        <Field label="Referencia" hint="Opcional. Número de transferencia o soporte.">
          <Input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Ej. Transferencia 849203" />
        </Field>
        <p className="rounded-2xl bg-stone-50 px-3.5 py-3 text-xs leading-relaxed text-ink/45">
          Si pagas en efectivo se registrará un egreso en la caja abierta. Sin caja abierta, usa transferencia.
        </p>
      </div>
    </Modal>
  );
}
