"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Banknote, Check, Clock, Split, TriangleAlert } from "lucide-react";
import {
  createSale,
  previewSalePlan,
  type CreateSaleInput,
  type SalePaymentInput,
} from "@/lib/domain/sales";
import { DomainError, errorMessage } from "@/lib/domain/errors";
import { baseUnitLabel } from "@/lib/domain/labels";
import { haptic, posSounds } from "@/lib/pos/sounds";
import { formatMoney, formatQty } from "@/lib/format";
import { centsToInput, cn, currencyInputToCents } from "@/lib/utils";
import type {
  Actor,
  BusinessSettings,
  CartPlan,
  CashSession,
  PaymentMethod,
  PresentationKind,
  SaleResult,
} from "@/lib/domain/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export interface CheckoutLine {
  productId: string;
  presentationId: string;
  productName: string;
  presentationName: string;
  presentationKind: PresentationKind;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

type MethodOption = PaymentMethod | "MIXED";

const METHODS: Array<{ value: MethodOption; label: string; icon: typeof Banknote }> = [
  { value: "CASH", label: "Efectivo", icon: Banknote },
  { value: "TRANSFER", label: "Transferencia", icon: ArrowLeftRight },
  { value: "MIXED", label: "Mixto", icon: Split },
  { value: "CREDIT", label: "Crédito", icon: Clock },
];

export function CheckoutModal({
  open,
  onClose,
  lines,
  actor,
  cashSession,
  business,
  onCompleted,
}: {
  open: boolean;
  onClose: () => void;
  lines: CheckoutLine[];
  actor: Actor | null;
  cashSession: CashSession;
  business: BusinessSettings;
  onCompleted: (result: SaleResult) => void;
}) {
  const [plan, setPlan] = useState<CartPlan | null>(null);
  const [method, setMethod] = useState<MethodOption>("CASH");
  const [discountInput, setDiscountInput] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [cashReceivedInput, setCashReceivedInput] = useState("");
  const [transferReference, setTransferReference] = useState("");
  const [mixedCashInput, setMixedCashInput] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [saleError, setSaleError] = useState<string | null>(null);

  const itemsKey = lines
    .map((line) => `${line.productId}:${line.presentationId}:${line.quantity}`)
    .join("|");

  useEffect(() => {
    if (!open) return;
    setMethod("CASH");
    setDiscountInput("");
    setCustomerName("");
    setCustomerPhone("");
    setNotes("");
    setCashReceivedInput("");
    setTransferReference("");
    setMixedCashInput("");
    setConfirmOpen(false);
    setProcessing(false);
    setSaleError(null);
    setPlan(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    previewSalePlan(
      lines.map((line) => ({
        productId: line.productId,
        presentationId: line.presentationId,
        quantity: line.quantity,
      })),
    )
      .then((result) => {
        if (!cancelled) setPlan(result);
      })
      .catch((error) => {
        if (!cancelled) setSaleError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, itemsKey]);

  const subtotalCents = useMemo(() => lines.reduce((sum, line) => sum + line.lineTotalCents, 0), [lines]);
  const discountParsed = discountInput.trim() === "" ? 0 : currencyInputToCents(discountInput);
  const discountValid = discountParsed !== null && discountParsed >= 0 && discountParsed <= subtotalCents;
  const discountCents = discountValid && discountParsed !== null ? discountParsed : 0;
  const totalCents = subtotalCents - discountCents;
  const creditNote = method === "CREDIT" && customerName.trim() === "";

  const paymentResult = useMemo((): {
    payments: SalePaymentInput[];
    cashReceivedCents?: number;
    changeCents: number;
    error: string | null;
  } => {
    if (totalCents <= 0) return { payments: [], changeCents: 0, error: "El total debe ser mayor que cero." };
    if (!discountValid) return { payments: [], changeCents: 0, error: "El descuento no es válido." };

    if (method === "CASH") {
      const received = cashReceivedInput.trim() === "" ? totalCents : currencyInputToCents(cashReceivedInput);
      if (received === null) return { payments: [], changeCents: 0, error: "Ingresa un valor de efectivo válido." };
      if (received < totalCents) {
        return {
          payments: [],
          changeCents: 0,
          error: `El efectivo recibido no alcanza. Faltan ${formatMoney(totalCents - received, { currency: business.currency })}.`,
        };
      }
      return {
        payments: [{ method: "CASH", amountCents: totalCents }],
        cashReceivedCents: received,
        changeCents: received - totalCents,
        error: null,
      };
    }

    if (method === "TRANSFER") {
      return {
        payments: [{ method: "TRANSFER", amountCents: totalCents, reference: transferReference.trim() || null }],
        changeCents: 0,
        error: null,
      };
    }

    if (method === "CREDIT") {
      if (!customerName.trim()) {
        return { payments: [], changeCents: 0, error: "Para vender a crédito escribe el nombre del cliente." };
      }
      return {
        payments: [{ method: "CREDIT", amountCents: totalCents }],
        changeCents: 0,
        error: null,
      };
    }

    // Mixed: cash applied + transfer for the remainder.
    const cash = mixedCashInput.trim() === "" ? 0 : currencyInputToCents(mixedCashInput);
    if (cash === null || cash < 0) return { payments: [], changeCents: 0, error: "Ingresa un efectivo válido." };
    if (cash > totalCents) {
      return { payments: [], changeCents: 0, error: "El efectivo aplicado no puede superar el total." };
    }
    const transfer = totalCents - cash;
    const payments: SalePaymentInput[] = [];
    if (cash > 0) payments.push({ method: "CASH", amountCents: cash });
    if (transfer > 0) payments.push({ method: "TRANSFER", amountCents: transfer, reference: transferReference.trim() || null });
    return { payments, changeCents: 0, error: null };
  }, [
    totalCents,
    discountValid,
    method,
    cashReceivedInput,
    transferReference,
    mixedCashInput,
    customerName,
    business.currency,
  ]);

  const needsOpen = Boolean(plan?.needsOpenSacks);
  const planReady = plan !== null;
  const openBlocked = needsOpen && !confirmOpen;
  const canSubmit =
    Boolean(actor) &&
    planReady &&
    Boolean(plan?.valid) &&
    !openBlocked &&
    paymentResult.error === null &&
    discountValid &&
    totalCents > 0 &&
    !processing;

  const handleMethod = (next: MethodOption) => {
    setMethod(next);
    setSaleError(null);
    if (next === "MIXED") {
      setMixedCashInput(centsToInput(Math.floor(totalCents / 2)));
    }
  };

  const handleSubmit = async () => {
    if (!actor || !plan || processing) return;
    if (plan.errors.length > 0) {
      setSaleError(plan.errors[0]);
      return;
    }
    if (plan.needsOpenSacks && !confirmOpen) {
      setSaleError("Confirma la apertura de bultos para continuar.");
      return;
    }
    if (paymentResult.error) {
      setSaleError(paymentResult.error);
      return;
    }

    setProcessing(true);
    setSaleError(null);
    try {
      const payload: CreateSaleInput = {
        items: lines.map((line) => ({
          productId: line.productId,
          presentationId: line.presentationId,
          quantity: line.quantity,
        })),
        payments: paymentResult.payments,
        discountCents,
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
        notes: notes.trim() || null,
        cashReceivedCents: paymentResult.cashReceivedCents,
        confirmOpenSacks: plan.needsOpenSacks ? confirmOpen : false,
      };
      const result = await createSale(payload, actor);
      void posSounds.play("success", 0.55);
      haptic([12, 40, 18]);
      onCompleted(result);
    } catch (error) {
      void posSounds.play("error", 0.5);
      haptic([30, 30, 30]);
      if (error instanceof DomainError && error.code === "NEEDS_OPEN_CONFIRMATION") {
        const fresh = await previewSalePlan(
          lines.map((line) => ({
            productId: line.productId,
            presentationId: line.presentationId,
            quantity: line.quantity,
          })),
        ).catch(() => null);
        if (fresh) setPlan(fresh);
      }
      if (error instanceof DomainError && (error.code === "STALE_PLAN" || error.code === "INSUFFICIENT_STOCK")) {
        const fresh = await previewSalePlan(
          lines.map((line) => ({
            productId: line.productId,
            presentationId: line.presentationId,
            quantity: line.quantity,
          })),
        ).catch(() => null);
        if (fresh) setPlan(fresh);
        setConfirmOpen(false);
      }
      const message = errorMessage(error);
      setSaleError(message);
      toast.error(message);
    } finally {
      setProcessing(false);
    }
  };

  const changeCents = paymentResult.changeCents;
  const mixedTransferCents = totalCents - (mixedCashInput.trim() === "" ? 0 : currencyInputToCents(mixedCashInput) ?? 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cobrar venta"
      description={`Caja ${cashSession.number}. La venta se guarda primero en este dispositivo.`}
      size="lg"
      footer={
        <div className="flex flex-col gap-3">
          {saleError ? (
            <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>{saleError}</p>
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="md" onClick={onClose} disabled={processing} className="flex-1">
              Volver al carrito
            </Button>
            <Button
              variant="primary"
              size="md"
              className="flex-[1.5]"
              loading={processing}
              disabled={!canSubmit}
              leftIcon={<Check className="h-4 w-4" aria-hidden />}
              onClick={() => void handleSubmit()}
            >
              Cobrar {formatMoney(totalCents, { currency: business.currency })}
            </Button>
          </div>
          <p className="text-center text-[11px] text-ink/35">
            El inventario, el kardex y la caja se actualizan en la misma transacción local.
          </p>
        </div>
      }
    >
      <div className="rounded-2xl bg-stone-50 p-3.5">
        <div className="max-h-36 space-y-2 overflow-y-auto pr-1">
          {lines.map((line) => (
            <div key={`${line.productId}:${line.presentationId}`} className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-semibold text-ink">{line.productName}</span>
                <span className="block text-xs text-ink/45">
                  {line.presentationName} · {formatQty(line.quantity, 3)} × {formatMoney(line.unitPriceCents, { currency: business.currency })}
                </span>
              </span>
              <span className="shrink-0 font-semibold text-ink">{formatMoney(line.lineTotalCents, { currency: business.currency })}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-1.5 border-t border-ink/[0.07] pt-3">
          <div className="flex items-center justify-between text-sm text-ink/55">
            <span>Subtotal</span>
            <span>{formatMoney(subtotalCents, { currency: business.currency })}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-ink/70">Descuento</span>
            <div className="relative w-36">
              <Input
                value={discountInput}
                onChange={(event) => setDiscountInput(event.target.value.replace(/,/g, "."))}
                inputMode="decimal"
                placeholder="0"
                aria-label="Descuento"
                className="h-10 pr-3 text-right text-sm font-semibold"
              />
            </div>
          </div>
          {!discountValid ? (
            <p className="text-right text-xs text-danger">El descuento debe estar entre 0 y el subtotal.</p>
          ) : null}
          <div className="flex items-end justify-between border-t border-ink/[0.07] pt-2.5">
            <span className="text-sm font-bold text-ink">Total</span>
            <span className="font-display text-3xl font-semibold leading-none tracking-tight text-forest-800">
              {formatMoney(totalCents, { currency: business.currency })}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Field label="Cliente" hint={creditNote ? "Obligatorio para crédito." : "Opcional. Se imprime en el ticket."}>
          <Input
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            placeholder="Nombre del cliente"
            autoComplete="off"
          />
        </Field>
        <Field label="WhatsApp del cliente" hint="Para enviarle el ticket al instante.">
          <Input
            value={customerPhone}
            onChange={(event) => setCustomerPhone(event.target.value)}
            placeholder="300 123 4567"
            inputMode="tel"
            autoComplete="off"
          />
        </Field>
      </div>

      <div className="mt-5">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">¿Cómo paga?</p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {METHODS.map((option) => {
            const Icon = option.icon;
            const active = method === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => handleMethod(option.value)}
                className={cn(
                  "flex h-14 items-center justify-center gap-2 rounded-2xl border-2 text-sm font-bold transition",
                  active
                    ? "border-forest-700 bg-forest-50 text-forest-900"
                    : "border-transparent bg-stone-50 text-ink/50 hover:border-ink/10 hover:bg-white hover:text-ink",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-ink/[0.07] p-4">
        {method === "CASH" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Efectivo recibido" hint="Déjalo vacío para asumir el valor exacto.">
              <Input
                value={cashReceivedInput}
                onChange={(event) => setCashReceivedInput(event.target.value.replace(/,/g, "."))}
                placeholder={formatMoney(totalCents, { currency: business.currency })}
                inputMode="decimal"
                autoComplete="off"
              />
            </Field>
            <div className="flex flex-col justify-center rounded-2xl bg-emerald-50 px-4 py-3">
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-700/70">Cambio</span>
              <span className="mt-1 font-display text-2xl font-semibold leading-none text-emerald-900">
                {formatMoney(Math.max(0, changeCents), { currency: business.currency })}
              </span>
            </div>
          </div>
        ) : null}

        {method === "TRANSFER" ? (
          <Field label="Referencia de transferencia" hint="Opcional. Ayuda a conciliar la caja con el banco.">
            <Input
              value={transferReference}
              onChange={(event) => setTransferReference(event.target.value)}
              placeholder="Ej. Nequi 849203"
              autoComplete="off"
            />
          </Field>
        ) : null}

        {method === "CREDIT" ? (
          <div className="flex items-start gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              Se registrará como <strong>cuenta por cobrar</strong> por {formatMoney(totalCents, { currency: business.currency })}. El nombre del
              cliente es obligatorio.
            </p>
          </div>
        ) : null}

        {method === "MIXED" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Efectivo aplicado" hint="El resto se cobra por transferencia.">
              <Input
                value={mixedCashInput}
                onChange={(event) => setMixedCashInput(event.target.value.replace(/,/g, "."))}
                inputMode="decimal"
                placeholder="0"
                autoComplete="off"
              />
            </Field>
            <Field label="Transferencia" hint="Calculado automáticamente.">
              <div className="flex h-12 items-center rounded-2xl border border-ink/10 bg-stone-50 px-3.5 text-sm font-semibold text-ink">
                {formatMoney(Math.max(0, mixedTransferCents), { currency: business.currency })}
              </div>
            </Field>
          </div>
        ) : null}
      </div>

      {plan && !plan.valid ? (
        <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700">
          {plan.errors[0]}
        </div>
      ) : null}

      {plan?.needsOpenSacks ? (
        <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-amber-950">
                Se abrirá{plan.opens.length === 1 ? "" : "n"} {plan.opens.length} bulto{plan.opens.length === 1 ? "" : "s"} para cubrir el granel
              </p>
              <p className="mt-1 text-xs leading-relaxed text-amber-900/70">
                Cada apertura queda registrada en el kardex como APERTURA_BULTO. El stock total en kilos no cambia; solo su
                composición entre bultos cerrados y granel.
              </p>
            </div>
            <Badge tone="warning">Requiere confirmación</Badge>
          </div>
          <ul className="mt-3 space-y-1.5">
            {plan.opens.map((open) => (
              <li key={open.lotId} className="flex items-center justify-between gap-3 rounded-xl bg-white/70 px-3 py-2 text-sm">
                <span className="min-w-0 truncate text-ink/75">
                  {open.productName} · {open.presentationName}
                </span>
                <span className="shrink-0 font-bold text-ink">
                  {formatQty(open.weightBase)} {baseUnitLabel(open.baseUnit)}
                </span>
              </li>
            ))}
          </ul>
          <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl bg-white/75 px-3 py-2.5 text-sm font-semibold text-amber-950">
            <input
              type="checkbox"
              checked={confirmOpen}
              onChange={(event) => setConfirmOpen(event.target.checked)}
              className="h-5 w-5 shrink-0 accent-forest-700"
            />
            Confirmo abrir {plan.opens.length} bulto{plan.opens.length === 1 ? "" : "s"} y continuar con la venta.
          </label>
        </div>
      ) : null}

      <div className="mt-4">
        <Field label="Nota para el ticket" hint="Opcional. Ej. pedido, dirección o acuerdo con el cliente.">
          <Input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Ej. Entrega mañana en la finca"
            autoComplete="off"
          />
        </Field>
      </div>
    </Modal>
  );
}
