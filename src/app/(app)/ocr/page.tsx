"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowRight,
  Check,
  FileText,
  Loader2,
  PackageCheck,
  Plus,
  ReceiptText,
  ScanLine,
  Sparkles,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { errorMessage } from "@/lib/domain/errors";
import { dateInputToIso, newId } from "@/lib/domain/ids";
import { createSupplier } from "@/lib/domain/meta";
import { roundBase, roundMoney } from "@/lib/domain/money";
import { baseUnitLabel } from "@/lib/domain/labels";
import { can } from "@/lib/domain/permissions";
import { receiveShipment, type ReceiveResult } from "@/lib/domain/purchases";
import { formatBytes, storeAttachment } from "@/lib/files";
import { formatMoney, formatQty, toDateInputValue } from "@/lib/format";
import { extractInvoiceWithLocalOcr, extractInvoiceWithServer } from "@/lib/ocr/client";
import type { OcrExtraction, OcrExtractionItem } from "@/lib/ocr/types";
import { centsToInput, cn, currencyInputToCents, inputToNumber } from "@/lib/utils";
import type { Presentation, Product, Supplier } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { PermissionDenied } from "@/components/auth/permission-denied";

interface OcrCatalog {
  products: Product[];
  presentations: Presentation[];
  suppliers: Supplier[];
}

interface ReviewItem {
  key: string;
  description: string;
  productId: string;
  mode: "SACK" | "BULK";
  sackPresentationId: string;
  quantity: string;
  weightPerSack: string;
  lineTotal: string;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function tokens(value: string): string[] {
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

function guessProductId(description: string, products: Product[]): string {
  const descriptionTokens = new Set(tokens(description));
  if (descriptionTokens.size === 0) return "";
  let bestId = "";
  let bestScore = 0;
  for (const product of products) {
    const productTokens = new Set(tokens(`${product.name} ${product.sku}`));
    let common = 0;
    for (const token of descriptionTokens) if (productTokens.has(token)) common += 1;
    const score = common / descriptionTokens.size;
    if (score > bestScore) {
      bestScore = score;
      bestId = product.id;
    }
  }
  return bestScore >= 0.45 ? bestId : "";
}

function defaultSack(presentations: Presentation[]): Presentation | null {
  const sacks = presentations.filter((presentation) => presentation.kind === "SACK" && presentation.active);
  return sacks.find((presentation) => presentation.isDefault) ?? sacks[0] ?? null;
}

function isSackUnit(unit: string | null | undefined): boolean {
  if (!unit) return false;
  const normalized = normalizeText(unit);
  return normalized.includes("bult") || normalized.includes("saco");
}

function convertOcrQuantity(quantity: number, unit: string | null, product: Product | null, mode: "SACK" | "BULK"): number {
  if (mode !== "BULK" || !unit) return quantity;
  const normalized = normalizeText(unit);
  if (product?.baseUnit === "kg" && (normalized.includes("lb") || normalized.includes("libra"))) {
    return roundBase(quantity * 0.45359237);
  }
  if (product?.baseUnit === "lb" && (normalized === "kg" || normalized.includes("kilo"))) {
    return roundBase(quantity / 0.45359237);
  }
  return quantity;
}

function lineCentsFromOcr(item: OcrExtractionItem): number | null {
  if (item.lineTotalCents !== null) return item.lineTotalCents;
  if (item.quantity !== null && item.unitPriceCents !== null) {
    return roundMoney(item.quantity * item.unitPriceCents);
  }
  return null;
}

function OcrWorkspace() {
  const actor = useActor();
  const catalog = useLiveQuery<OcrCatalog>(async () => {
    const [products, presentations, suppliers] = await Promise.all([
      db.products.filter((product) => product.active && !product.deletedAt).toArray(),
      db.presentations.filter((presentation) => presentation.active).toArray(),
      db.suppliers.filter((supplier) => supplier.active).toArray(),
    ]);
    return {
      products: products.sort((a, b) => a.name.localeCompare(b.name, "es")),
      presentations: presentations.sort((a, b) => a.sortOrder - b.sortOrder),
      suppliers: suppliers.sort((a, b) => a.name.localeCompare(b.name, "es")),
    };
  }, []);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [extracted, setExtracted] = useState(false);
  const [processing, setProcessing] = useState<"server" | "local" | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [supplierChoice, setSupplierChoice] = useState("");
  const [newSupplierName, setNewSupplierName] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [invoiceTotal, setInvoiceTotal] = useState("");
  const [itemNote, setItemNote] = useState("");
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ReceiveResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const presentationsByProduct = useMemo(() => {
    const map = new Map<string, Presentation[]>();
    for (const presentation of catalog?.presentations ?? []) {
      const list = map.get(presentation.productId) ?? [];
      list.push(presentation);
      map.set(presentation.productId, list);
    }
    return map;
  }, [catalog]);
  const productsById = useMemo(() => new Map((catalog?.products ?? []).map((product) => [product.id, product])), [catalog]);

  const makeReviewItemFromOcr = (source: OcrExtractionItem): ReviewItem => {
    const productId = guessProductId(source.description, catalog?.products ?? []);
    const product = productId ? productsById.get(productId) ?? null : null;
    const sackPres = product ? defaultSack(presentationsByProduct.get(product.id) ?? []) : null;
    const sackByUnit = isSackUnit(source.unit);
    const shouldUseSack = Boolean(sackPres) && (sackByUnit || (source.unit === null && /\b(bulto|saco)\b/i.test(source.description)));
    const mode: "SACK" | "BULK" = shouldUseSack ? "SACK" : "BULK";
    const quantity = source.quantity ?? 1;
    const converted = convertOcrQuantity(quantity, source.unit, product, mode);
    const totalCents = lineCentsFromOcr(source);
    return {
      key: newId(),
      description: source.description,
      productId,
      mode,
      sackPresentationId: mode === "SACK" ? sackPres?.id ?? "" : "",
      quantity: String(mode === "SACK" ? quantity : converted),
      weightPerSack: mode === "SACK" ? String(sackPres?.factor ?? product?.sackWeightNominal ?? 1) : "",
      lineTotal: totalCents !== null ? centsToInput(totalCents) : "",
    };
  };

  const applyExtraction = (extraction: OcrExtraction) => {
    setError(null);
    setExtracted(true);
    setResult(null);
    setItemNote(
      extraction.items.length === 0
        ? "El OCR no detectó líneas de producto. Agrégalas manualmente y revisa los datos de cabecera."
        : "Revisa cada línea: producto, presentación, cantidad, peso y total. Corrige lo que haga falta antes de confirmar.",
    );
    const supplierName = extraction.supplierName?.trim() ?? "";
    const match = supplierName
      ? (catalog?.suppliers ?? []).find(
          (supplier) =>
            normalizeText(supplier.name) === normalizeText(supplierName) ||
            normalizeText(supplier.name).includes(normalizeText(supplierName)) ||
            normalizeText(supplierName).includes(normalizeText(supplier.name)),
        )
      : undefined;
    if (match) {
      setSupplierChoice(match.id);
      setNewSupplierName("");
    } else {
      setSupplierChoice("__new__");
      setNewSupplierName(supplierName);
    }
    setInvoiceNumber(extraction.invoiceNumber ?? "");
    setInvoiceDate(extraction.invoiceDate ?? toDateInputValue());
    setDueDate(extraction.dueDate ?? "");
    const mappedItems = extraction.items.map(makeReviewItemFromOcr);
    const sumCents = mappedItems.reduce((sum, item) => {
      const cents = currencyInputToCents(item.lineTotal);
      return sum + (cents ?? 0);
    }, 0);
    setInvoiceTotal(centsToInput(extraction.totalCents ?? (mappedItems.length ? sumCents : 0)));
    setItems(mappedItems);
  };

  const handleFile = (selected: File | null) => {
    if (!selected) return;
    if (selected.size > 12 * 1024 * 1024) {
      setError("El archivo supera 12 MB. Usa una foto más liviana o divide el PDF.");
      return;
    }
    setFile(selected);
    setError(null);
    setResult(null);
    setExtracted(false);
    setItems([]);
    setItemNote("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) handleFile(dropped);
  };

  const runProcessing = async () => {
    if (!file || processing) return;
    setError(null);
    setResult(null);
    setProcessing("server");
    setProgress(0);
    const server = await extractInvoiceWithServer(file);
    if (server.ok && server.data) {
      applyExtraction(server.data);
      setProcessing(null);
      toast.success("Datos extraídos. Revisa y confirma antes de guardar.");
      return;
    }
    if (file.type.startsWith("image/")) {
      setProcessing("local");
      try {
        const local = await extractInvoiceWithLocalOcr(file, (value) => setProgress(value));
        applyExtraction(local);
        toast.info(
          server.code === "OCR_NOT_CONFIGURED"
            ? "OCR local listo. Revisa la propuesta antes de confirmar."
            : "El OCR remoto no respondió; se usó el OCR local como respaldo.",
        );
      } catch (caught) {
        setError(
          `No se pudo leer la imagen: ${caught instanceof Error ? caught.message : "error desconocido"}. Puedes digitar los datos manualmente.`,
        );
      }
    } else {
      setError(server.error ?? "No se pudo leer el PDF. Configura OPENAI_API_KEY o digita los datos manualmente.");
    }
    setProcessing(null);
  };

  const blankItem = (): ReviewItem => ({
    key: newId(),
    description: "",
    productId: "",
    mode: "BULK",
    sackPresentationId: "",
    quantity: "1",
    weightPerSack: "",
    lineTotal: "",
  });

  const startManual = () => {
    setError(null);
    setResult(null);
    setExtracted(true);
    setSupplierChoice((current) => current || "__new__");
    setInvoiceDate(invoiceDate || toDateInputValue());
    setItems((current) => (current.length ? current : [blankItem()]));
    setItemNote("Captura manual de la factura. Completa las líneas y confirma.");
  };

  const updateItem = (key: string, patch: Partial<ReviewItem>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const addItem = () => setItems((current) => [...current, blankItem()]);
  const removeItem = (key: string) => setItems((current) => current.filter((item) => item.key !== key));

  const productChange = (item: ReviewItem, productId: string) => {
    const product = productId ? productsById.get(productId) ?? null : null;
    const sack = product ? defaultSack(presentationsByProduct.get(product.id) ?? []) : null;
    const nextMode: "SACK" | "BULK" = item.mode === "SACK" && sack ? "SACK" : "BULK";
    updateItem(item.key, {
      productId,
      mode: nextMode,
      sackPresentationId: nextMode === "SACK" ? sack?.id ?? "" : "",
      weightPerSack: nextMode === "SACK" ? String(sack?.factor ?? "") : "",
    });
  };

  const switchMode = (item: ReviewItem, mode: "SACK" | "BULK") => {
    const presentations = item.productId ? presentationsByProduct.get(item.productId) ?? [] : [];
    if (mode === "SACK") {
      const sack = defaultSack(presentations);
      if (!sack) {
        toast.error("Este producto no tiene una presentación de bulto activa.");
        return;
      }
      updateItem(item.key, {
        mode,
        sackPresentationId: sack.id,
        weightPerSack: String(sack.factor),
        quantity: "1",
      });
      return;
    }
    const qty = inputToNumber(item.quantity) ?? 0;
    const weight = inputToNumber(item.weightPerSack) ?? 0;
    updateItem(item.key, {
      mode,
      sackPresentationId: "",
      weightPerSack: "",
      quantity: String(roundBase(Math.max(0, qty * weight))),
    });
  };

  const previews = useMemo(
    () =>
      items.map((item) => {
        const product = item.productId ? productsById.get(item.productId) ?? null : null;
        const presentations = item.productId ? presentationsByProduct.get(item.productId) ?? [] : [];
        const sackPresentations = presentations.filter((presentation) => presentation.kind === "SACK");
        const quantity = inputToNumber(item.quantity) ?? 0;
        const weight = inputToNumber(item.weightPerSack) ?? 0;
        const base = item.mode === "SACK" ? roundBase(quantity * weight) : roundBase(quantity);
        const totalCents = currencyInputToCents(item.lineTotal);
        const costPerBase = totalCents !== null && base > 0 ? totalCents / base : null;
        return { item, product, sackPresentations, base, totalCents, costPerBase };
      }),
    [items, productsById, presentationsByProduct],
  );

  const inventoryValuePreview = previews.reduce((sum, preview) => sum + (preview.totalCents ?? 0), 0);
  const receivedBasePreview = previews.reduce((sum, preview) => sum + preview.base, 0);
  const invoiceTotalCents = invoiceTotal.trim() === "" ? null : currencyInputToCents(invoiceTotal);
  const invoicePreview = invoiceTotalCents ?? inventoryValuePreview;
  const invoiceDifference = invoicePreview - inventoryValuePreview;

  const handleConfirm = async () => {
    if (!actor || saving) return;
    setError(null);
    if (!catalog) return;
    if (!supplierChoice) {
      setError("Selecciona o crea el proveedor de la factura.");
      return;
    }
    if (supplierChoice === "__new__" && !newSupplierName.trim()) {
      setError("Escribe el nombre del nuevo proveedor.");
      return;
    }
    const positiveLines: Array<{
      productId: string;
      sackPresentationId: string | null;
      closedSacks: number;
      actualWeightPerSackBase: number | null;
      bulkBase: number;
      lineTotalCents: number;
    }> = [];

    for (const preview of previews) {
      const { item, product, base, totalCents } = preview;
      if (base <= 0.000001) continue;
      if (!product) {
        setError("Una línea con cantidad no tiene producto asignado.");
        return;
      }
      if (item.mode === "SACK") {
        if (!item.sackPresentationId) {
          setError(`Selecciona la presentación de bulto para ${product.name}.`);
          return;
        }
        if (!Number.isInteger(inputToNumber(item.quantity))) {
          setError(`La cantidad de bultos de ${product.name} debe ser entera.`);
          return;
        }
        if ((inputToNumber(item.weightPerSack) ?? 0) <= 0) {
          setError(`Ingresa el peso real por bulto de ${product.name}.`);
          return;
        }
      }
      if (totalCents === null || totalCents < 0) {
        setError(`Ingresa el total de la línea para ${product.name}.`);
        return;
      }
      const quantity = inputToNumber(item.quantity) ?? 0;
      const weight = inputToNumber(item.weightPerSack) ?? 0;
      positiveLines.push({
        productId: product.id,
        sackPresentationId: item.mode === "SACK" ? item.sackPresentationId : null,
        closedSacks: item.mode === "SACK" ? quantity : 0,
        actualWeightPerSackBase: item.mode === "SACK" ? weight : null,
        bulkBase: item.mode === "BULK" ? quantity : 0,
        lineTotalCents: totalCents,
      });
    }

    if (positiveLines.length === 0) {
      setError("Agrega al menos una línea con cantidad y producto.");
      return;
    }
    if (invoiceTotal.trim() !== "" && (invoiceTotalCents === null || invoiceTotalCents < 0)) {
      setError("Ingresa un total de factura válido o déjalo vacío.");
      return;
    }

    setSaving(true);
    try {
      let supplierId = supplierChoice;
      if (supplierChoice === "__new__") {
        const supplier = await createSupplier({ name: newSupplierName.trim() }, actor);
        supplierId = supplier.id;
      }
      let attachmentId: string | null = null;
      let attachmentName: string | null = null;
      if (file) {
        const attachment = await storeAttachment(file);
        attachmentId = attachment.id;
        attachmentName = attachment.name;
      }
      const created = await receiveShipment(
        {
          supplierId,
          invoiceNumber: invoiceNumber.trim() || undefined,
          invoiceDate: invoiceDate ? dateInputToIso(invoiceDate) : undefined,
          dueDate: dueDate ? dateInputToIso(dueDate) : undefined,
          invoiceTotalCents: invoiceTotalCents ?? undefined,
          notes: "Factura procesada con OCR y revisada por una persona.",
          attachmentId,
          attachmentName,
          source: "OCR",
          lines: positiveLines.map((line) => ({
            productId: line.productId,
            kind: "EXTRA" as const,
            sackPresentationId: line.sackPresentationId,
            closedSacks: line.closedSacks,
            actualWeightPerSackBase: line.actualWeightPerSackBase,
            bulkBase: line.bulkBase,
            lineTotalCents: line.lineTotalCents,
          })),
        },
        actor,
      );
      setResult(created);
      toast.success("Factura registrada: inventario y cuenta por pagar actualizados.");
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const resetAll = () => {
    setFile(null);
    setExtracted(false);
    setProcessing(null);
    setProgress(0);
    setError(null);
    setResult(null);
    setSupplierChoice("");
    setNewSupplierName("");
    setInvoiceNumber("");
    setInvoiceDate("");
    setDueDate("");
    setInvoiceTotal("");
    setItemNote("");
    setItems([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  if (!catalog) {
    return (
      <div className="space-y-6">
        <div className="h-20 animate-pulse rounded-3xl bg-white/70" />
        <div className="h-96 animate-pulse rounded-3xl bg-white/70" />
      </div>
    );
  }

  if (result) {
    return (
      <div>
        <PageHeader
          eyebrow="OCR con revisión humana"
          title="Factura registrada"
          description="El inventario, el kardex y la cuenta por pagar ya quedaron actualizados. La factura original está guardada como respaldo."
        />
        <div className="mx-auto max-w-2xl rounded-3xl border border-emerald-200 bg-white p-6 text-center shadow-card sm:p-8">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-50 text-emerald-700">
            <Check className="h-8 w-8" aria-hidden />
          </span>
          <h2 className="mt-4 font-display text-3xl font-semibold text-ink">{result.receipt.number}</h2>
          <p className="mt-1 text-sm text-ink/50">
            {result.receipt.supplierName} · Factura {result.receipt.invoiceNumber}
          </p>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-stone-50 p-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Inventario</p>
              <p className="mt-1 font-display text-xl font-semibold text-ink">{formatMoney(result.receipt.inventoryValueCents)}</p>
            </div>
            <div className="rounded-2xl bg-stone-50 p-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Cuenta por pagar</p>
              <p className="mt-1 font-display text-xl font-semibold text-ink">{formatMoney(result.invoice.totalCents)}</p>
            </div>
            <div className="rounded-2xl bg-stone-50 p-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Líneas</p>
              <p className="mt-1 font-display text-xl font-semibold text-ink">{result.items.length}</p>
            </div>
          </div>
          {result.receipt.attachmentName ? (
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
              <FileText className="h-3.5 w-3.5" aria-hidden />
              Original adjunto: {result.receipt.attachmentName}
            </p>
          ) : null}
          <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
            <Button variant="primary" leftIcon={<Plus className="h-4 w-4" aria-hidden />} onClick={resetAll}>
              Registrar otra factura
            </Button>
            <Link
              href="/recepcion"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-ink/10 bg-white px-5 text-sm font-semibold text-ink/60 transition hover:bg-stone-50"
            >
              Ir a recepción
            </Link>
            <Link
              href="/reportes?tab=cartera"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-ink/10 bg-white px-5 text-sm font-semibold text-ink/60 transition hover:bg-stone-50"
            >
              Ver cartera
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Contabilidad asistida"
        title="Facturas de proveedor con OCR"
        description="Sube una foto o PDF. La máquina propone; tú revisas y confirmas. Solo al confirmar se crean los movimientos de inventario y la cuenta por pagar."
        actions={
          <Link href="/recepcion" className="inline-flex h-12 items-center gap-2 rounded-2xl border border-ink/10 bg-white px-4 text-sm font-semibold text-ink/60 transition hover:bg-stone-50">
            Recepción de pedidos
          </Link>
        }
      />

      <div className="mb-5 flex items-start gap-2 rounded-3xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 text-sm leading-relaxed text-amber-950 sm:px-5">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          <strong>Revisión humana obligatoria.</strong> Un OCR puede confundir cantidades, precios o números de factura.
          Verifica cada línea antes de confirmar; nada se guarda automáticamente.
        </p>
      </div>

      <Card className="mb-6">
        <div
          className="p-5 sm:p-6"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          {!file ? (
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed border-ink/10 bg-stone-50/70 px-6 py-10 text-center transition hover:border-forest-700/30 hover:bg-forest-50/40">
              <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-white text-forest-700 shadow-sm">
                <Upload className="h-7 w-7" aria-hidden />
              </span>
              <span className="mt-4 font-display text-xl font-semibold text-ink">Sube la factura del proveedor</span>
              <span className="mt-1.5 max-w-lg text-sm leading-relaxed text-ink/50">
                Arrastra una imagen o PDF aquí, o toca para seleccionar. Formatos: JPG, PNG, WEBP o PDF.
              </span>
              <span className="mt-4 inline-flex h-11 items-center gap-2 rounded-2xl bg-forest-700 px-4 text-sm font-semibold text-white">
                <Upload className="h-4 w-4" aria-hidden />
                Seleccionar archivo
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                className="sr-only"
                onChange={(event) => handleFile(event.target.files?.[0] ?? null)}
              />
            </label>
          ) : (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex h-32 w-full shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-ink/[0.06] bg-stone-50 sm:w-44">
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrl} alt="Factura seleccionada" className="h-full w-full object-contain" />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-ink/35">
                    <FileText className="h-9 w-9" aria-hidden />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em]">PDF</span>
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-ink">{file.name}</p>
                <p className="mt-0.5 text-xs text-ink/45">{formatBytes(file.size)}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={processing !== null}
                    disabled={processing !== null}
                    leftIcon={<Sparkles className="h-4 w-4" aria-hidden />}
                    onClick={() => void runProcessing()}
                  >
                    {extracted ? "Volver a procesar" : "Procesar OCR"}
                  </Button>
                  <label className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-ink/10 bg-white px-3 text-xs font-semibold text-ink/55 transition hover:bg-stone-50">
                    Cambiar archivo
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="sr-only"
                      onChange={(event) => handleFile(event.target.files?.[0] ?? null)}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setFile(null)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-ink/40 transition hover:bg-red-50 hover:text-danger"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                    Quitar
                  </button>
                </div>
                {processing ? (
                  <div className="mt-3">
                    <div className="h-2 overflow-hidden rounded-full bg-stone-100">
                      <div
                        className="h-full rounded-full bg-forest-600 transition-all"
                        style={{ width: `${Math.max(8, Math.round(progress * 100))}%` }}
                      />
                    </div>
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink/45">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      {processing === "local" ? "Leyendo la imagen en este dispositivo…" : "Enviando al OCR remoto…"}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {!extracted ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink/[0.06] pt-4">
              <Button variant="ghost" size="sm" onClick={startManual} leftIcon={<ReceiptText className="h-4 w-4" aria-hidden />}>
                Digitar la factura manualmente
              </Button>
              <p className="text-xs leading-relaxed text-ink/40">
                Sin conexión, el OCR local funciona para imágenes después de la primera descarga del modelo. Para PDF se requiere conexión y OCR remoto configurado.
              </p>
            </div>
          ) : null}

          {error ? (
            <div className="mt-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>{error}</p>
            </div>
          ) : null}
        </div>
      </Card>

      {!extracted ? (
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { icon: Upload, title: "1. Sube", text: "Toma una foto nítida o sube el PDF original de la factura." },
            { icon: ScanLine, title: "2. Revisa", text: "El OCR propone proveedor, ítems, cantidades, costos y totales." },
            { icon: PackageCheck, title: "3. Confirma", text: "Al confirmar se crean kardex, factura del proveedor y cuenta por pagar." },
          ].map((step) => {
            const Icon = step.icon;
            return (
              <div key={step.title} className="rounded-3xl border border-ink/[0.06] bg-white/70 p-5">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-forest-50 text-forest-700">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <p className="mt-3 text-sm font-bold text-ink">{step.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink/45">{step.text}</p>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div className="mb-3 flex items-start gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm leading-relaxed text-sky-900">
            <ScanLine className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>{itemNote || "Revisa los datos extraídos antes de confirmar."}</p>
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.35fr_0.65fr]">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-xl font-semibold text-ink">Líneas de la factura</h2>
                  <p className="mt-0.5 text-xs text-ink/45">
                    Asigna cada línea a un producto. La cantidad a granel se registra en unidad base.
                  </p>
                </div>
                <Button variant="secondary" size="sm" leftIcon={<Plus className="h-4 w-4" aria-hidden />} onClick={addItem}>
                  Agregar línea
                </Button>
              </div>

              {previews.length === 0 ? (
                <Card className="p-8 text-center">
                  <p className="text-sm font-semibold text-ink">No hay líneas todavía</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink/45">
                    Agrega una línea si el OCR no detectó productos o si la factura tiene más ítems.
                  </p>
                  <Button variant="primary" size="sm" className="mt-4" onClick={addItem} leftIcon={<Plus className="h-4 w-4" aria-hidden />}>
                    Agregar primera línea
                  </Button>
                </Card>
              ) : (
                previews.map((preview, index) => {
                  const { item, product, sackPresentations } = preview;
                  const baseUnit = baseUnitLabel(product?.baseUnit ?? "kg");
                  const canSack = sackPresentations.length > 0;
                  const selectedSack = sackPresentations.find((presentation) => presentation.id === item.sackPresentationId);
                  return (
                    <Card key={item.key} className="p-4 sm:p-5">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Línea {index + 1}</p>
                        <button
                          type="button"
                          onClick={() => removeItem(item.key)}
                          aria-label="Quitar línea"
                          className="flex h-10 w-10 items-center justify-center rounded-xl text-ink/30 transition hover:bg-red-50 hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>

                      <div className="mt-2 grid gap-3 sm:grid-cols-2">
                        <Field label="Producto" required>
                          <Select value={item.productId} onChange={(event) => productChange(item, event.target.value)}>
                            <option value="">Selecciona un producto del catálogo…</option>
                            {catalog.products.map((entry) => (
                              <option key={entry.id} value={entry.id}>
                                {entry.name} · {entry.sku}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Descripción en la factura">
                          <Input value={item.description} onChange={(event) => updateItem(item.key, { description: event.target.value })} placeholder="Texto del proveedor" />
                        </Field>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold uppercase tracking-[0.12em] text-ink/35">Se recibió como</span>
                        <button
                          type="button"
                          disabled={!canSack}
                          onClick={() => switchMode(item, "SACK")}
                          className={cn(
                            "inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-35",
                            item.mode === "SACK"
                              ? "border-forest-700 bg-forest-50 text-forest-900"
                              : "border-ink/[0.07] bg-white text-ink/45 hover:text-ink",
                          )}
                        >
                          Bulto
                        </button>
                        <button
                          type="button"
                          onClick={() => switchMode(item, "BULK")}
                          className={cn(
                            "inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition",
                            item.mode === "BULK"
                              ? "border-amber-400 bg-amber-50 text-amber-950"
                              : "border-ink/[0.07] bg-white text-ink/45 hover:text-ink",
                          )}
                        >
                          Granel / suelto
                        </button>
                        {!canSack && product ? <span className="text-[11px] text-ink/35">Este producto no tiene bultos activos.</span> : null}
                      </div>

                      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
                        {item.mode === "SACK" ? (
                          <>
                            <Field label="Presentación" className="lg:col-span-4">
                              <Select
                                value={item.sackPresentationId}
                                onChange={(event) => {
                                  const presentation = sackPresentations.find((entry) => entry.id === event.target.value);
                                  updateItem(item.key, {
                                    sackPresentationId: event.target.value,
                                    weightPerSack: presentation ? String(presentation.factor) : item.weightPerSack,
                                  });
                                }}
                                className="h-11 rounded-xl text-sm"
                              >
                                <option value="">Selecciona…</option>
                                {sackPresentations.map((presentation) => (
                                  <option key={presentation.id} value={presentation.id}>
                                    {presentation.name}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                            <Field label="Bultos recibidos" className="lg:col-span-2">
                              <Input
                                value={item.quantity}
                                onChange={(event) => updateItem(item.key, { quantity: event.target.value.replace(/[^\d]/g, "") })}
                                inputMode="numeric"
                                className="h-11 rounded-xl text-sm"
                              />
                            </Field>
                            <Field label={`Peso real por bulto (${baseUnit})`} className="lg:col-span-3">
                              <Input
                                value={item.weightPerSack}
                                onChange={(event) => updateItem(item.key, { weightPerSack: event.target.value.replace(/,/g, ".") })}
                                inputMode="decimal"
                                placeholder={selectedSack ? String(selectedSack.factor) : "40"}
                                className="h-11 rounded-xl text-sm"
                              />
                            </Field>
                          </>
                        ) : (
                          <Field label={`Cantidad a granel (${baseUnit})`} className="lg:col-span-5">
                            <Input
                              value={item.quantity}
                              onChange={(event) => updateItem(item.key, { quantity: event.target.value.replace(/,/g, ".") })}
                              inputMode="decimal"
                              className="h-11 rounded-xl text-sm"
                            />
                          </Field>
                        )}
                        <Field label="Total de la línea" hint="Importe de la factura para esta línea." className={item.mode === "SACK" ? "lg:col-span-3" : "lg:col-span-5"}>
                          <Input
                            value={item.lineTotal}
                            onChange={(event) => updateItem(item.key, { lineTotal: event.target.value.replace(/,/g, ".") })}
                            inputMode="decimal"
                            placeholder="0"
                            className="h-11 rounded-xl text-sm"
                          />
                        </Field>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-xs text-ink/45">
                        <span>
                          Base recibida: <strong className="text-ink/70">{formatQty(preview.base)} {baseUnit}</strong>
                          {preview.costPerBase !== null ? ` · costo ${formatMoney(preview.costPerBase, { decimals: 2 })}/${baseUnit}` : ""}
                        </span>
                        <span className="font-display text-lg font-semibold text-forest-800">
                          {preview.totalCents === null ? "—" : formatMoney(preview.totalCents)}
                        </span>
                      </div>
                    </Card>
                  );
                })
              )}
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader title="Datos de la factura" description="Corrige lo que el OCR haya entendido mal." />
                <div className="space-y-3 p-5 pt-3 sm:p-6 sm:pt-3">
                  <Field label="Proveedor" required>
                    <Select
                      value={supplierChoice}
                      onChange={(event) => {
                        setSupplierChoice(event.target.value);
                        if (event.target.value !== "__new__") setNewSupplierName("");
                      }}
                    >
                      <option value="">Selecciona…</option>
                      {catalog.suppliers.map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.name}
                        </option>
                      ))}
                      <option value="__new__">Nuevo proveedor…</option>
                    </Select>
                  </Field>
                  {supplierChoice === "__new__" ? (
                    <Field label="Nombre del nuevo proveedor" required>
                      <Input value={newSupplierName} onChange={(event) => setNewSupplierName(event.target.value)} placeholder="Razón social o nombre" />
                    </Field>
                  ) : null}
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Número de factura">
                      <Input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} placeholder="FV-9001" />
                    </Field>
                    <Field label="Fecha de factura">
                      <Input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Vencimiento">
                      <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
                    </Field>
                    <Field label="Total factura" hint="Vacío = valor de lo recibido.">
                      <Input value={invoiceTotal} onChange={(event) => setInvoiceTotal(event.target.value.replace(/,/g, "."))} inputMode="decimal" placeholder="0" />
                    </Field>
                  </div>
                </div>
              </Card>

              <Card>
                <div className="p-5 sm:p-6">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">Resumen para confirmar</p>
                  <div className="mt-4 space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-ink/45">Cantidad recibida</span>
                      <span className="font-semibold text-ink">{formatQty(receivedBasePreview)} base</span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-ink/45">Valor de inventario</span>
                      <span className="font-semibold text-ink">{formatMoney(inventoryValuePreview)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-ink/[0.06] pt-2.5">
                      <span className="text-ink/45">Total factura / CxP</span>
                      <span className="font-semibold text-ink">{formatMoney(invoicePreview)}</span>
                    </div>
                    {invoiceDifference !== 0 ? (
                      <p className="rounded-2xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900/80">
                        La factura difiere del valor de inventario en {formatMoney(invoiceDifference)}. Se guardará la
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
                    leftIcon={<Check className="h-5 w-5" aria-hidden />}
                    onClick={() => void handleConfirm()}
                  >
                    Confirmar y registrar factura
                  </Button>
                  <p className="mt-2 text-center text-[11px] leading-relaxed text-ink/35">
                    Se crearán movimientos de entrada por cada línea y una cuenta por pagar por el total de la factura.
                  </p>
                </div>
              </Card>

              <div className="rounded-3xl border border-forest-700/10 bg-forest-50/50 p-5">
                <p className="text-sm font-bold text-forest-900">¿El OCR no leyó bien?</p>
                <p className="mt-1.5 text-xs leading-relaxed text-ink/55">
                  Corrige los campos aquí mismo. También puedes usar el botón “Volver a procesar” con una foto más
                  nítida o cambiar de archivo sin perder lo que ya revisaste. Nada se guarda hasta confirmar.
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function OcrPage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  if (!can(user.role, "receipts.manage")) {
    return (
      <PermissionDenied
        title="El OCR de facturas es de bodega o del dueño"
        description="Tu rol actual no permite registrar facturas de proveedor ni entradas de inventario."
      />
    );
  }
  return <OcrWorkspace />;
}
