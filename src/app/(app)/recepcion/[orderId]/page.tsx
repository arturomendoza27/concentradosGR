"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CalendarDays,
  FileText,
  PackageCheck,
  Paperclip,
  Plus,
  Trash2,
  TriangleAlert,
  Truck,
  X,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { errorMessage } from "@/lib/domain/errors";
import { dateInputToIso, newId } from "@/lib/domain/ids";
import { roundBase, roundMoney } from "@/lib/domain/money";
import { receiveOrder } from "@/lib/domain/purchases";
import { can } from "@/lib/domain/permissions";
import { baseUnitLabel, ORDER_STATUS_LABELS } from "@/lib/domain/labels";
import { formatBytes, storeAttachment } from "@/lib/files";
import { formatDate, formatMoney, formatQty, toDateInputValue } from "@/lib/format";
import { centsToInput, cn, currencyInputToCents, inputToNumber } from "@/lib/utils";
import type { Presentation, Product, PurchaseOrder, PurchaseOrderItem, Supplier } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { BackLink, EmptyState, PageHeader } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { PermissionDenied } from "@/components/auth/permission-denied";

interface CmrData {
  order: PurchaseOrder | null;
  items: PurchaseOrderItem[];
  products: Product[];
  presentations: Presentation[];
  supplier: Supplier | null;
}

interface CmrLineState {
  key: string;
  orderItemId: string | null;
  kind: "ORDERED" | "EXTRA";
  productId: string;
  sackPresentationId: string;
  closedSacks: string;
  actualWeight: string;
  damagedSacks: string;
  damagedWeight: string;
  bulk: string;
  cost: string;
}

function integerInput(value: string): string {
  return value.replace(/[^\d]/g, "");
}

function decimalInput(value: string): string {
  return value.replace(/,/g, ".").replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
}

function makeOrderedLine(
  item: PurchaseOrderItem,
  products: Product[],
  presentations: Presentation[],
): CmrLineState {
  const product = products.find((entry) => entry.id === item.productId);
  const presentation = presentations.find((entry) => entry.id === item.sackPresentationId);
  const weight = item.sackFactor ?? presentation?.factor ?? product?.sackWeightNominal ?? 0;
  return {
    key: item.id,
    orderItemId: item.id,
    kind: "ORDERED",
    productId: item.productId,
    sackPresentationId: item.sackPresentationId ?? "",
    closedSacks: "0",
    actualWeight: weight > 0 ? String(weight) : "",
    damagedSacks: "0",
    damagedWeight: "0",
    bulk: "0",
    cost: centsToInput(item.unitCostBaseCents),
  };
}

function makeExtraLine(): CmrLineState {
  return {
    key: newId(),
    orderItemId: null,
    kind: "EXTRA",
    productId: "",
    sackPresentationId: "",
    closedSacks: "0",
    actualWeight: "",
    damagedSacks: "0",
    damagedWeight: "0",
    bulk: "0",
    cost: "",
  };
}

function CmrForm({ data, actor }: { data: CmrData; actor: ReturnType<typeof useActor> }) {
  const order = data.order as PurchaseOrder;
  const router = useRouter();
  const productsById = useMemo(() => new Map(data.products.map((product) => [product.id, product])), [data.products]);
  const presentationsById = useMemo(() => new Map(data.presentations.map((presentation) => [presentation.id, presentation])), [data.presentations]);
  const presentationsByProduct = useMemo(() => {
    const map = new Map<string, Presentation[]>();
    for (const presentation of data.presentations) {
      if (!presentation.active) continue;
      const list = map.get(presentation.productId) ?? [];
      list.push(presentation);
      map.set(presentation.productId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
    return map;
  }, [data.presentations]);
  const orderedItemsById = useMemo(() => new Map(data.items.map((item) => [item.id, item])), [data.items]);
  const sellableProducts = useMemo(
    () => data.products.filter((product) => product.active && !product.deletedAt).sort((a, b) => a.name.localeCompare(b.name, "es")),
    [data.products],
  );

  const [lines, setLines] = useState<CmrLineState[]>(() => data.items.map((item) => makeOrderedLine(item, data.products, data.presentations)));
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(toDateInputValue());
  const [dueDate, setDueDate] = useState("");
  const [invoiceTotal, setInvoiceTotal] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateLine = (key: string, patch: Partial<CmrLineState>) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const addExtra = () => setLines((current) => [...current, makeExtraLine()]);

  const removeExtra = (key: string) => {
    setLines((current) => current.filter((line) => line.orderItemId !== null || line.key !== key));
  };

  const fillOrdered = (line: CmrLineState) => {
    const item = line.orderItemId ? orderedItemsById.get(line.orderItemId) : null;
    if (!item) return;
    const product = productsById.get(line.productId);
    const presentation = presentationsById.get(line.sackPresentationId);
    const weight = item.sackFactor ?? presentation?.factor ?? product?.sackWeightNominal ?? 0;
    updateLine(line.key, {
      closedSacks: String(item.sacks),
      actualWeight: weight > 0 ? String(weight) : "",
      damagedSacks: "0",
      damagedWeight: "0",
      bulk: String(item.bulkBase),
    });
  };

  const previews = useMemo(
    () =>
      lines.map((line) => {
        const product = productsById.get(line.productId) ?? null;
        const sackPres = presentationsById.get(line.sackPresentationId) ?? null;
        const orderedItem = line.orderItemId ? orderedItemsById.get(line.orderItemId) ?? null : null;
        const activeSacks = presentationsByProduct.get(line.productId)?.filter((presentation) => presentation.kind === "SACK") ?? [];
        const canReceiveSacks = line.kind === "ORDERED" ? Boolean(line.sackPresentationId) : activeSacks.length > 0;
        const closedSacks = Math.max(0, Math.floor(inputToNumber(line.closedSacks) ?? 0));
        const actualWeight = inputToNumber(line.actualWeight) ?? 0;
        const damagedSacks = Math.max(0, Math.floor(inputToNumber(line.damagedSacks) ?? 0));
        const damagedWeight = Math.max(0, inputToNumber(line.damagedWeight) ?? 0);
        const bulk = Math.max(0, inputToNumber(line.bulk) ?? 0);
        const totalBase = roundBase(closedSacks * actualWeight + damagedWeight + bulk);
        const costCents = currencyInputToCents(line.cost);
        const totalCents = costCents === null ? 0 : roundMoney(totalBase * costCents);
        return {
          line,
          product,
          sackPres,
          orderedItem,
          activeSacks,
          canReceiveSacks,
          closedSacks,
          actualWeight,
          damagedSacks,
          damagedWeight,
          bulk,
          totalBase,
          costCents: costCents ?? 0,
          costValid: costCents !== null && costCents >= 0,
          totalCents,
        };
      }),
    [lines, productsById, presentationsById, presentationsByProduct, orderedItemsById],
  );

  const receivedPreview = previews.reduce((sum, preview) => sum + preview.totalBase, 0);
  const inventoryValuePreview = previews.reduce((sum, preview) => sum + preview.totalCents, 0);
  const invoiceTotalPreview = invoiceTotal.trim() === "" ? inventoryValuePreview : currencyInputToCents(invoiceTotal);
  const invoiceDifferenceCents =
    invoiceTotalPreview !== null ? invoiceTotalPreview - inventoryValuePreview : 0;
  const orderedPreviousReceived = data.items.reduce((sum, item) => sum + item.receivedBase, 0);
  const orderedRequested = data.items.reduce((sum, item) => sum + item.requestedBase, 0);

  const handleFile = (selected: File | null) => {
    if (!selected) {
      setFile(null);
      return;
    }
    if (selected.size > 12 * 1024 * 1024) {
      setError("El archivo supera 12 MB. Intenta con una foto más liviana o divide el PDF.");
      setFile(null);
      return;
    }
    setError(null);
    setFile(selected);
  };

  const handleSubmit = async () => {
    if (!actor || saving) return;
    setError(null);

    const receiptLines = [];
    for (const preview of previews) {
      if (preview.totalBase <= 0.000001) continue;
      if (!preview.product) {
        setError("Una línea no tiene producto seleccionado.");
        return;
      }
      if (preview.closedSacks > 0) {
        if (!preview.line.sackPresentationId) {
          setError(`Selecciona la presentación de bulto para ${preview.product.name}.`);
          return;
        }
        if (preview.actualWeight <= 0) {
          setError(`Ingresa el peso real por bulto para ${preview.product.name}.`);
          return;
        }
      }
      if (preview.damagedSacks > 0 && preview.damagedWeight <= 0) {
        setError(`Ingresa el peso total de los bultos dañados de ${preview.product.name}.`);
        return;
      }
      if (!preview.costValid) {
        setError(`Ingresa un costo válido para ${preview.product.name}.`);
        return;
      }
      receiptLines.push({
        orderItemId: preview.line.orderItemId,
        productId: preview.product.id,
        sackPresentationId: preview.line.sackPresentationId || null,
        kind: preview.line.kind,
        closedSacks: preview.closedSacks,
        actualWeightPerSackBase: preview.actualWeight || null,
        damagedSacks: preview.damagedSacks,
        damagedWeightBase: preview.damagedWeight,
        bulkBase: preview.bulk,
        unitCostBaseCents: preview.costCents,
      });
    }

    if (receiptLines.length === 0) {
      setError("Registra al menos una cantidad recibida.");
      return;
    }

    const invoiceTotalCents = invoiceTotal.trim() === "" ? null : currencyInputToCents(invoiceTotal);
    if (invoiceTotal.trim() !== "" && (invoiceTotalCents === null || invoiceTotalCents < 0)) {
      setError("Ingresa un total de factura válido.");
      return;
    }

    setSaving(true);
    try {
      let attachmentId: string | null = null;
      let attachmentName: string | null = null;
      if (file) {
        const attachment = await storeAttachment(file);
        attachmentId = attachment.id;
        attachmentName = attachment.name;
      }
      const result = await receiveOrder(
        order.id,
        {
          supplierId: order.supplierId,
          invoiceNumber: invoiceNumber.trim() || undefined,
          invoiceDate: invoiceDate ? dateInputToIso(invoiceDate) : undefined,
          dueDate: dueDate ? dateInputToIso(dueDate) : undefined,
          invoiceTotalCents,
          notes: notes.trim() || null,
          attachmentId,
          attachmentName,
          source: "ORDER",
          lines: receiptLines,
        },
        actor,
      );
      toast.success(
        `Recepción ${result.receipt.number} registrada. Pedido ${ORDER_STATUS_LABELS[result.order?.status ?? order.status].toLowerCase()}.`,
      );
      router.push(`/pedidos/${order.id}`);
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={`Pedido ${order.number} · ${order.supplierName}`}
        title="Registrar recepción"
        description="Ingresa lo que realmente llegó. Los pesos reales y los bultos dañados se registran tal cual para que el costo y el kardex sean correctos."
        actions={
          <Link href={`/pedidos/${order.id}`} className="inline-flex h-12 items-center gap-2 rounded-2xl border border-ink/10 bg-white px-4 text-sm font-semibold text-ink/60 transition hover:bg-stone-50">
            Ver pedido
          </Link>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-3xl border border-ink/[0.06] bg-white px-4 py-3 text-xs text-ink/50 shadow-card sm:px-6">
        <Badge tone={order.status === "PARTIALLY_RECEIVED" ? "warning" : order.status === "SENT" ? "info" : "success"}>
          {ORDER_STATUS_LABELS[order.status]}
        </Badge>
        <span>
          Pedido: {formatQty(orderedRequested)} base · recibido antes: {formatQty(orderedPreviousReceived)} base
        </span>
        {order.expectedDate ? <span>· entrega estimada {formatDate(order.expectedDate)}</span> : null}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.45fr_0.75fr]">
        <div className="space-y-4">
          {previews.map((preview, index) => {
            const product = preview.product;
            const item = preview.orderedItem;
            const isExtra = preview.line.kind === "EXTRA";
            const baseUnit = baseUnitLabel(product?.baseUnit ?? "kg");
            const pending = item ? Math.max(0, item.requestedBase - item.receivedBase) : null;
            return (
              <Card key={preview.line.key} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">
                        {isExtra ? "Producto no pedido" : `Producto ${index + 1}`}
                      </p>
                      {isExtra ? <Badge tone="info">Recepción adicional</Badge> : null}
                      {!isExtra ? <Badge tone="outline">{preview.line.sackPresentationId ? preview.sackPres?.name ?? preview.orderedItem?.sackPresentationName ?? "Bulto" : "Solo granel"}</Badge> : null}
                    </div>
                    {isExtra ? (
                      <Select
                        value={preview.line.productId}
                        onChange={(event) => {
                          const productId = event.target.value;
                          const selectedProduct = productsById.get(productId);
                          const sacks = presentationsByProduct.get(productId)?.filter((presentation) => presentation.kind === "SACK") ?? [];
                          const defaultSack = sacks.find((presentation) => presentation.isDefault) ?? sacks[0];
                          updateLine(preview.line.key, {
                            productId,
                            sackPresentationId: defaultSack?.id ?? "",
                            actualWeight: defaultSack ? String(defaultSack.factor) : "",
                            cost: selectedProduct ? centsToInput(selectedProduct.avgCostBaseCents) : "",
                            closedSacks: "0",
                            damagedSacks: "0",
                            damagedWeight: "0",
                            bulk: "0",
                          });
                        }}
                        className="mt-2"
                        aria-label="Producto no pedido"
                      >
                        <option value="">Selecciona un producto…</option>
                        {sellableProducts.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.name} · {entry.sku}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <h3 className="mt-1 font-display text-xl font-semibold leading-tight text-ink">{product?.name ?? preview.orderedItem?.productName}</h3>
                    )}
                  </div>
                  {isExtra ? (
                    <button
                      type="button"
                      onClick={() => removeExtra(preview.line.key)}
                      aria-label="Quitar producto no pedido"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-ink/30 transition hover:bg-red-50 hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  ) : null}
                </div>

                {item ? (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-xs text-ink/50">
                    <span>
                      <span className="font-semibold text-ink/70">Pedido:</span>{" "}
                      {item.sacks > 0 ? `${item.sacks} bulto(s) × ${formatQty(item.sackFactor ?? 0)}` : null}
                      {item.sacks > 0 && item.bulkBase > 0 ? " + " : ""}
                      {item.bulkBase > 0 ? `${formatQty(item.bulkBase)} granel` : null}
                    </span>
                    <span>
                      <span className="font-semibold text-ink/70">Recibido antes:</span> {formatQty(item.receivedBase)} base
                    </span>
                    <span className={pending && pending > 0.000001 ? "font-semibold text-amber-700" : "font-semibold text-emerald-700"}>
                      {pending && pending > 0.000001 ? `Faltan ${formatQty(pending)} base` : "Completo"}
                    </span>
                    {item.receivedBase <= 0.000001 ? (
                      <button
                        type="button"
                        onClick={() => fillOrdered(preview.line)}
                        className="ml-auto inline-flex min-h-[44px] items-center rounded-full bg-white px-4 py-2 text-xs font-bold text-forest-700 shadow-sm ring-1 ring-forest-700/10 transition hover:bg-forest-50"
                      >
                        Llenar lo pedido
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
                  {preview.canReceiveSacks ? (
                    <>
                      {isExtra ? (
                        <Field label="Presentación del bulto" className="lg:col-span-4">
                          <Select
                            value={preview.line.sackPresentationId}
                            onChange={(event) => {
                              const presentation = presentationsById.get(event.target.value);
                              updateLine(preview.line.key, {
                                sackPresentationId: event.target.value,
                                actualWeight: presentation ? String(presentation.factor) : preview.line.actualWeight,
                              });
                            }}
                            className="h-11 rounded-xl text-sm"
                          >
                            <option value="">Selecciona…</option>
                            {preview.activeSacks.map((presentation) => (
                              <option key={presentation.id} value={presentation.id}>
                                {presentation.name}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      ) : null}
                      <Field label="Bultos cerrados recibidos" className={cn("lg:col-span-2", !isExtra && "sm:col-span-1")}>
                        <Input
                          value={preview.line.closedSacks}
                          onChange={(event) => updateLine(preview.line.key, { closedSacks: integerInput(event.target.value) })}
                          inputMode="numeric"
                          placeholder="0"
                          className="h-11 rounded-xl text-sm"
                        />
                      </Field>
                      <Field label={`Peso real por bulto (${baseUnit})`} hint="Verifica en báscula." className="lg:col-span-3">
                        <Input
                          value={preview.line.actualWeight}
                          onChange={(event) => updateLine(preview.line.key, { actualWeight: decimalInput(event.target.value) })}
                          inputMode="decimal"
                          placeholder={preview.sackPres ? String(preview.sackPres.factor) : "40"}
                          className="h-11 rounded-xl text-sm"
                        />
                      </Field>
                      <Field label="Bultos dañados → granel" className="lg:col-span-3">
                        <Input
                          value={preview.line.damagedSacks}
                          onChange={(event) => updateLine(preview.line.key, { damagedSacks: integerInput(event.target.value) })}
                          inputMode="numeric"
                          placeholder="0"
                          className="h-11 rounded-xl text-sm"
                        />
                      </Field>
                      <Field label={`Peso total dañado a granel (${baseUnit})`} hint="No entra como bulto cerrado." className="lg:col-span-4">
                        <Input
                          value={preview.line.damagedWeight}
                          onChange={(event) => updateLine(preview.line.key, { damagedWeight: decimalInput(event.target.value) })}
                          inputMode="decimal"
                          placeholder="0"
                          className="h-11 rounded-xl text-sm"
                        />
                      </Field>
                    </>
                  ) : null}
                  <Field label={`Granel suelto recibido (${baseUnit})`} className="lg:col-span-4">
                    <Input
                      value={preview.line.bulk}
                      onChange={(event) => updateLine(preview.line.key, { bulk: decimalInput(event.target.value) })}
                      inputMode="decimal"
                      placeholder="0"
                      className="h-11 rounded-xl text-sm"
                    />
                  </Field>
                  <Field label={`Costo real por ${baseUnit}`} hint="Se usa para inventario y cuenta por pagar." className="lg:col-span-4">
                    <Input
                      value={preview.line.cost}
                      onChange={(event) => updateLine(preview.line.key, { cost: decimalInput(event.target.value) })}
                      inputMode="decimal"
                      placeholder="0"
                      className="h-11 rounded-xl text-sm"
                    />
                  </Field>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-stone-50 px-3.5 py-2.5">
                  <span className="text-xs text-ink/45">
                    Total recibido: <strong className="text-ink/75">{formatQty(preview.totalBase)} {baseUnit}</strong>
                    {preview.damagedSacks > 0 ? ` · ${preview.damagedSacks} dañado(s) a granel` : ""}
                  </span>
                  <span className="font-display text-xl font-semibold text-forest-800">{formatMoney(preview.totalCents)}</span>
                </div>
              </Card>
            );
          })}

          <button
            type="button"
            onClick={addExtra}
            className="inline-flex h-12 items-center gap-2 rounded-2xl border border-dashed border-ink/15 bg-white/60 px-4 text-sm font-semibold text-ink/55 transition hover:border-forest-700/30 hover:bg-white hover:text-forest-700"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Agregar producto no pedido
          </button>

          <Card>
            <CardHeader
              title="Factura del proveedor"
              description="Adjunta la foto o PDF original para contabilidad. La factura genera una cuenta por pagar por su total."
            />
            <div className="grid gap-3 p-5 pt-3 sm:grid-cols-2 sm:p-6 sm:pt-3">
              <Field label="Número de factura" hint="Si se deja vacío se usa S/F-REC.">
                <Input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} placeholder="FV-9001" />
              </Field>
              <Field label="Total factura proveedor" hint="Si lo dejas vacío se usa el valor de lo recibido.">
                <Input
                  value={invoiceTotal}
                  onChange={(event) => setInvoiceTotal(decimalInput(event.target.value))}
                  inputMode="decimal"
                  placeholder="0"
                />
              </Field>
              <Field label="Fecha de factura">
                <div className="relative">
                  <CalendarDays className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/30" aria-hidden />
                  <Input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} className="pl-10" />
                </div>
              </Field>
              <Field label="Vencimiento" hint="Opcional. Se usa para alertas de cartera.">
                <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Notas de la recepción">
                  <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ej. faltaron 2 bultos, el proveedor repone el viernes." />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <p className="mb-1.5 text-[13px] font-semibold text-ink/70">Foto o PDF de la factura</p>
                {file ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-ink/[0.07] bg-stone-50 px-3.5 py-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-forest-700 shadow-sm">
                      <FileText className="h-4 w-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{file.name}</p>
                      <p className="mt-0.5 text-xs text-ink/40">{formatBytes(file.size)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFile(null)}
                      aria-label="Quitar archivo"
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-ink/35 transition hover:bg-red-50 hover:text-danger"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                ) : (
                  <label className="flex min-h-[72px] cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-ink/15 bg-stone-50 px-4 text-sm font-semibold text-ink/45 transition hover:border-forest-700/30 hover:bg-forest-50/50 hover:text-forest-700">
                    <Paperclip className="h-4 w-4" aria-hidden />
                    Adjuntar foto o PDF (máx. 12 MB)
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="sr-only"
                      onChange={(event) => handleFile(event.target.files?.[0] ?? null)}
                    />
                  </label>
                )}
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <div className="p-5 sm:p-6">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Resumen de la recepción</p>
              <div className="mt-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-ink/45">Cantidad recibida</span>
                  <span className="font-semibold text-ink">{formatQty(receivedPreview)} base</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-ink/45">Valor de inventario</span>
                  <span className="font-semibold text-ink">{formatMoney(inventoryValuePreview)}</span>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-ink/[0.06] pt-2.5">
                  <span className="text-ink/45">Total factura / CxP</span>
                  <span className="font-semibold text-ink">
                    {invoiceTotalPreview === null ? "—" : formatMoney(invoiceTotalPreview)}
                  </span>
                </div>
                {invoiceDifferenceCents !== 0 && invoiceTotalPreview !== null ? (
                  <p className="rounded-2xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900/80">
                    La factura difiere del valor de inventario en {formatMoney(invoiceDifferenceCents)}. Se registrará como
                    diferencia para revisión contable.
                  </p>
                ) : null}
              </div>
              {error ? (
                <div className="mt-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <p>{error}</p>
                </div>
              ) : null}
              <Button
                variant="primary"
                size="lg"
                fullWidth
                className="mt-5"
                loading={saving}
                leftIcon={<PackageCheck className="h-5 w-5" aria-hidden />}
                onClick={() => void handleSubmit()}
              >
                Guardar recepción
              </Button>
              <Link
                href={`/pedidos/${order.id}`}
                className="mt-2 flex h-11 items-center justify-center rounded-2xl text-sm font-semibold text-ink/40 transition hover:bg-ink/5 hover:text-ink"
              >
                Cancelar
              </Link>
            </div>
          </Card>

          <div className="rounded-3xl border border-forest-700/10 bg-forest-50/50 p-5">
            <p className="text-sm font-bold text-forest-900">Cómo se calcula el costo</p>
            <p className="mt-1.5 text-xs leading-relaxed text-ink/55">
              El costo real por kilo se calcula con el peso real recibido. Si el bulto pesa menos de lo nominal, el
              costo por kilo sube y el stock total en kilos baja. Los bultos dañados suman como granel, no como bulto cerrado.
            </p>
          </div>

          <div className="rounded-3xl border border-ink/[0.06] bg-white p-5">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-ink/35">
              <Truck className="h-3.5 w-3.5" aria-hidden />
              Proveedor
            </p>
            <p className="mt-2 text-sm font-bold text-ink">{order.supplierName}</p>
            {data.supplier?.phone ? <p className="mt-1 text-xs text-ink/45">{data.supplier.phone}</p> : null}
            {data.supplier?.contactName ? <p className="mt-0.5 text-xs text-ink/45">Contacto: {data.supplier.contactName}</p> : null}
          </div>
        </div>
      </div>
    </>
  );
}

export default function ReceptionDetailPage() {
  const params = useParams<{ orderId: string }>();
  const orderId = params?.orderId;
  const user = useAuthStore((state) => state.user);
  const actor = useActor();

  const data = useLiveQuery<CmrData | null>(async () => {
    if (!orderId) return null;
    const order = await db.purchaseOrders.get(orderId);
    if (!order) return { order: null, items: [], products: [], presentations: [], supplier: null };
    const [items, products, presentations, supplier] = await Promise.all([
      db.purchaseOrderItems.where("orderId").equals(orderId).toArray(),
      db.products.toArray(),
      db.presentations.toArray(),
      db.suppliers.get(order.supplierId),
    ]);
    return {
      order,
      items: items.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.productName.localeCompare(b.productName, "es")),
      products,
      presentations,
      supplier: supplier ?? null,
    };
  }, [orderId]);

  const initializedOrder = useRef<string | null>(null);

  if (!user) return null;
  if (!can(user.role, "receipts.manage")) {
    return (
      <PermissionDenied
        title="La recepción de mercancía es de bodega o del dueño"
        description="Tu rol actual no permite registrar entradas de inventario."
      />
    );
  }

  if (data === undefined) {
    return (
      <div className="space-y-6">
        <div className="h-24 animate-pulse rounded-3xl bg-white/70" />
        <div className="grid gap-6 xl:grid-cols-[1.4fr_0.7fr]">
          <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
          <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
        </div>
      </div>
    );
  }

  if (!data || !data.order) {
    return (
      <div>
        <BackLink href="/recepcion">Volver a recepción</BackLink>
        <EmptyState
          icon={<PackageCheck className="h-6 w-6" aria-hidden />}
          title="Pedido no encontrado"
          description="El pedido que intentas recibir no existe o fue eliminado."
        />
      </div>
    );
  }

  const order = data.order;
  const receivable = ["SENT", "PARTIALLY_RECEIVED", "RECEIVED"].includes(order.status);
  if (!receivable) {
    return (
      <div>
        <BackLink href={`/pedidos/${order.id}`}>Volver al pedido</BackLink>
        <EmptyState
          icon={<PackageCheck className="h-6 w-6" aria-hidden />}
          title={order.status === "DRAFT" ? "Envía el pedido antes de recibirlo" : "Este pedido ya no admite recepción"}
          description={
            order.status === "DRAFT"
              ? "Marca el pedido como enviado para poder registrar la mercancía que llegue."
              : "El pedido está cerrado o cancelado. Su historial de recepciones se conserva en el detalle."
          }
          action={
            <Link href={`/pedidos/${order.id}`} className="inline-flex h-12 items-center rounded-2xl bg-forest-700 px-5 text-sm font-semibold text-white">
              Ver pedido
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div>
      <BackLink href={`/pedidos/${order.id}`}>Volver al pedido</BackLink>
      <CmrForm key={order.id} data={data} actor={actor} />
    </div>
  );
}
