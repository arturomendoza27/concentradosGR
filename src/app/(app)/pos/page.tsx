"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronRight,
  Loader2,
  Package,
  Pencil,
  Plus,
  Scale,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  TriangleAlert,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { getActiveCashSession } from "@/lib/domain/cash";
import { baseUnitLabel, presentationUnitLabel } from "@/lib/domain/labels";
import { can } from "@/lib/domain/permissions";
import { previewSalePlan } from "@/lib/domain/sales";
import { formatMoney, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  CartPlan,
  CashSession,
  Category,
  Presentation,
  Product,
  SaleLineDraft,
  SaleResult,
} from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useAppStore } from "@/lib/app-store";
import { useActor } from "@/lib/auth/use-actor";
import { useOnlineStatus } from "@/lib/hooks/use-online";
import { haptic, posSounds } from "@/lib/pos/sounds";
import { ProductPickerModal } from "@/components/pos/product-picker-modal";
import { CheckoutModal, type CheckoutLine } from "@/components/pos/checkout-modal";
import { OpenCashModal } from "@/components/pos/open-cash-modal";
import { TicketModal } from "@/components/pos/ticket-modal";
import { CameraScanner } from "@/components/pos/camera-scanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";

const EMPTY_PLAN: CartPlan = { valid: true, errors: [], needsOpenSacks: false, opens: [] };

interface PosCatalog {
  products: Product[];
  presentations: Presentation[];
  categories: Category[];
  sackCounts: Record<string, number>;
}

interface PickerState {
  productId: string;
  presentationId: string | null;
  editingIndex: number | null;
  initialQuantity: number | null;
}

interface CartLineView extends CheckoutLine {
  baseUnit: string;
  unitLabel: string;
}

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function normalizeCart(lines: SaleLineDraft[]): SaleLineDraft[] {
  const merged = new Map<string, SaleLineDraft>();
  for (const line of lines) {
    const key = `${line.productId}:${line.presentationId}`;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity = Number((existing.quantity + line.quantity).toFixed(3));
    } else {
      merged.set(key, { ...line });
    }
  }
  return Array.from(merged.values());
}

function AccessDenied() {
  return (
    <div className="pos-surface flex min-h-dvh items-center justify-center px-6">
      <div className="w-full max-w-md rounded-3xl border border-ink/[0.06] bg-white p-8 text-center shadow-card">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-danger">
          <TriangleAlert className="h-6 w-6" aria-hidden />
        </span>
        <h1 className="font-display text-2xl font-semibold text-ink">Tu rol no puede vender</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink/55">
          El punto de venta está disponible para el dueño y los cajeros. Pide a un administrador que cambie tu rol si
          necesitas cobrar.
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex h-12 items-center gap-2 rounded-2xl bg-forest-700 px-5 text-sm font-semibold text-white"
        >
          Volver al inicio
        </Link>
      </div>
    </div>
  );
}

function CartLines({
  lines,
  onEdit,
  onRemove,
}: {
  lines: CartLineView[];
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
}) {
  if (lines.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
        <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-forest-50 text-forest-700">
          <ShoppingCart className="h-7 w-7" aria-hidden />
        </span>
        <p className="font-display text-xl font-semibold text-ink">El carrito está vacío</p>
        <p className="mt-1.5 max-w-[250px] text-sm leading-relaxed text-ink/50">
          Toca una presentación o escanea un código para empezar. Puedes mezclar bultos y granel del mismo producto.
        </p>
      </div>
    );
  }

  return (
    <ul className="space-y-2.5">
      {lines.map((line, index) => (
        <li key={`${line.productId}:${line.presentationId}`} className="rounded-2xl border border-ink/[0.06] bg-white p-3">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                line.presentationKind === "SACK" ? "bg-forest-50 text-forest-700" : "bg-amber-50 text-amber-700",
              )}
            >
              {line.presentationKind === "SACK" ? <Package className="h-4 w-4" aria-hidden /> : <Scale className="h-4 w-4" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-bold text-ink">{line.productName}</p>
                <p className="shrink-0 text-sm font-bold text-ink">{formatMoney(line.lineTotalCents)}</p>
              </div>
              <p className="mt-0.5 truncate text-xs font-medium text-ink/45">
                {line.presentationName} · {formatQty(line.quantity, 3)}{" "}
                {line.presentationKind === "SACK" ? (line.quantity === 1 ? "bulto" : "bultos") : line.unitLabel}
              </p>
              <div className="mt-2 flex items-center justify-between">
                <span className="rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-semibold text-ink/50">
                  {formatMoney(line.unitPriceCents)}
                  {line.presentationKind === "SACK" ? " / bulto" : ` / ${line.unitLabel}`}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onEdit(index)}
                    className="inline-flex h-11 items-center gap-1 rounded-xl px-3 text-xs font-semibold text-ink/45 transition hover:bg-stone-100 hover:text-forest-700"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(index)}
                    aria-label={`Quitar ${line.productName}`}
                    className="flex h-11 w-11 items-center justify-center rounded-xl text-ink/30 transition hover:bg-red-50 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function CartSummary({
  subtotalCents,
  plan,
  planLoading,
  onCheckout,
}: {
  subtotalCents: number;
  plan: CartPlan | undefined;
  planLoading: boolean;
  onCheckout: () => void;
}) {
  const hasError = plan && !plan.valid;
  const needsOpen = plan?.valid && plan.needsOpenSacks;
  const canPay = Boolean(plan?.valid) && !planLoading && subtotalCents > 0;

  return (
    <div>
      {(planLoading || hasError || needsOpen) && (
        <div className="mb-3">
          {planLoading ? (
            <p className="flex items-center gap-2 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-xs font-medium text-ink/45">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              Validando stock y presentaciones…
            </p>
          ) : hasError ? (
            <p className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {plan?.errors[0]}
            </p>
          ) : needsOpen ? (
            <p className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              Se abrirá{plan?.opens.length === 1 ? "" : "n"} {plan?.opens.length} bulto{plan?.opens.length === 1 ? "" : "s"} al cobrar. Tendrás
              que confirmarlo antes de cerrar la venta.
            </p>
          ) : null}
        </div>
      )}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs font-semibold text-ink/45">Subtotal</p>
          <p className="mt-0.5 text-[11px] text-ink/35">El descuento se aplica al cobrar.</p>
        </div>
        <p className="font-display text-3xl font-semibold leading-none tracking-tight text-ink">{formatMoney(subtotalCents)}</p>
      </div>
      <Button
        variant="primary"
        size="lg"
        fullWidth
        className="mt-4"
        disabled={!canPay}
        leftIcon={<Check className="h-5 w-5" aria-hidden />}
        onClick={onCheckout}
      >
        {subtotalCents > 0 ? `Cobrar ${formatMoney(subtotalCents)}` : "Carrito vacío"}
      </Button>
    </div>
  );
}

function PosScreen() {
  const user = useAuthStore((state) => state.user);
  const business = useAppStore((state) => state.business);
  const actor = useActor();
  const online = useOnlineStatus();
  const searchRef = useRef<HTMLInputElement>(null);

  const catalog = useLiveQuery(async (): Promise<PosCatalog> => {
    const [products, presentations, categories, sealedLots] = await Promise.all([
      db.products.filter((product) => product.active && !product.deletedAt).toArray(),
      db.presentations.filter((presentation) => presentation.active).toArray(),
      db.categories.toArray(),
      db.sackLots.where("status").equals("SEALED").toArray(),
    ]);
    const sackCounts: Record<string, number> = {};
    for (const lot of sealedLots) {
      sackCounts[lot.presentationId] = (sackCounts[lot.presentationId] ?? 0) + 1;
    }
    return {
      products: products.sort((a, b) => a.name.localeCompare(b.name, "es")),
      presentations: presentations.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "es")),
      categories: categories.sort((a, b) => a.name.localeCompare(b.name, "es")),
      sackCounts,
    };
  }, []);

  const activeSession = useLiveQuery(() => getActiveCashSession(), []);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [cart, setCart] = useState<SaleLineDraft[]>([]);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [cashModalOpen, setCashModalOpen] = useState(false);
  const [cashPurpose, setCashPurpose] = useState<"open" | "checkout">("open");
  const [ticketResult, setTicketResult] = useState<SaleResult | null>(null);

  const cartPlan = useLiveQuery(
    async () => (cart.length === 0 ? EMPTY_PLAN : previewSalePlan(cart)),
    [cart],
  );

  useEffect(() => {
    void posSounds.preload();
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches) {
      searchRef.current?.focus();
    }
  }, [ticketResult]);

  const presentationsByProduct = useMemo(() => {
    const map = new Map<string, Presentation[]>();
    if (!catalog) return map;
    for (const presentation of catalog.presentations) {
      const list = map.get(presentation.productId) ?? [];
      list.push(presentation);
      map.set(presentation.productId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "es"));
    }
    return map;
  }, [catalog]);

  const categoriesById = useMemo(
    () => new Map((catalog?.categories ?? []).map((category) => [category.id, category])),
    [catalog],
  );

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const term = fold(search.trim());
    return catalog.products.filter((product) => {
      if (categoryFilter !== "all" && product.categoryId !== categoryFilter) return false;
      if (!term) return true;
      return (
        fold(product.name).includes(term) ||
        fold(product.sku).includes(term) ||
        fold(product.barcode ?? "").includes(term)
      );
    });
  }, [catalog, search, categoryFilter]);

  const cartViews = useMemo<CartLineView[]>(() => {
    if (!catalog) return [];
    const productById = new Map(catalog.products.map((product) => [product.id, product]));
    const presentationById = new Map(catalog.presentations.map((presentation) => [presentation.id, presentation]));
    return cart
      .map((line) => {
        const product = productById.get(line.productId);
        const presentation = presentationById.get(line.presentationId);
        if (!product || !presentation) return null;
        return {
          productId: product.id,
          presentationId: presentation.id,
          productName: product.name,
          presentationName: presentation.name,
          presentationKind: presentation.kind,
          quantity: line.quantity,
          unitPriceCents: presentation.salePriceCents,
          lineTotalCents: Math.round(line.quantity * presentation.salePriceCents),
          baseUnit: product.baseUnit,
          unitLabel: presentationUnitLabel(presentation.kind, presentation.name, product.baseUnit),
        } satisfies CartLineView;
      })
      .filter(Boolean) as CartLineView[];
  }, [cart, catalog]);

  const subtotalCents = cartViews.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const cartCount = cart.length;

  if (!catalog) {
    return (
      <div className="pos-surface flex h-dvh items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-forest-700" aria-hidden />
      </div>
    );
  }

  const pickerProduct = picker ? catalog.products.find((product) => product.id === picker.productId) ?? null : null;
  const pickerPresentations = picker ? presentationsByProduct.get(picker.productId) ?? [] : [];

  const openPicker = (productId: string, presentationId?: string | null, editingIndex: number | null = null, initialQuantity: number | null = null) => {
    setPicker({ productId, presentationId: presentationId ?? null, editingIndex, initialQuantity });
  };

  const handleConfirmPick = (presentation: Presentation, quantity: number) => {
    if (!picker) return;
    setCart((current) => {
      let next: SaleLineDraft[];
      if (picker.editingIndex !== null) {
        next = current.map((line, index) =>
          index === picker.editingIndex
            ? { productId: picker.productId, presentationId: presentation.id, quantity }
            : line,
        );
      } else {
        const existing = current.findIndex(
          (line) => line.productId === picker.productId && line.presentationId === presentation.id,
        );
        if (existing >= 0) {
          next = current.map((line, index) =>
            index === existing ? { ...line, quantity: Number((line.quantity + quantity).toFixed(3)) } : line,
          );
        } else {
          next = [...current, { productId: picker.productId, presentationId: presentation.id, quantity }];
        }
      }
      return normalizeCart(next);
    });
    void posSounds.play(presentation.kind === "SACK" ? "sack" : "bulk", 0.42);
    haptic(10);
    setPicker(null);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const raw = search.trim();
    if (!raw) return;
    const folded = fold(raw);
    const exact = catalog.products.find(
      (product) => fold(product.barcode ?? "") === folded || fold(product.sku) === folded,
    );
    const chosen = exact ?? filteredProducts[0];
    if (!chosen) {
      void posSounds.play("error", 0.5);
      haptic(40);
      toast.error("No encontramos un producto con ese código o nombre.");
      return;
    }
    void posSounds.play("scan", 0.35);
    haptic(8);
    openPicker(chosen.id);
    setSearch("");
    setCategoryFilter("all");
    searchRef.current?.focus();
  };

  const handleCameraDetected = (code: string) => {
    setCameraOpen(false);
    const raw = code.trim();
    const folded = fold(raw);
    const product = catalog.products.find(
      (item) => fold(item.barcode ?? "") === folded || fold(item.sku) === folded,
    );
    if (!product) {
      void posSounds.play("error", 0.5);
      haptic(40);
      toast.error(`Código ${raw}: no está registrado en el catálogo.`);
      return;
    }
    void posSounds.play("scan", 0.35);
    haptic(12);
    openPicker(product.id);
    searchRef.current?.focus();
  };

  const handleEditLine = (index: number) => {
    const line = cart[index];
    if (!line) return;
    openPicker(line.productId, line.presentationId, index, line.quantity);
  };

  const handleRemoveLine = (index: number) => {
    setCart((current) => current.filter((_, currentIndex) => currentIndex !== index));
  };

  const handleCheckout = () => {
    if (!cartPlan?.valid) return;
    if (activeSession === undefined) {
      toast.info("Verificando la caja del turno…");
      return;
    }
    if (!activeSession) {
      setCashPurpose("checkout");
      setCashModalOpen(true);
      setCartOpen(false);
      return;
    }
    setCartOpen(false);
    setCheckoutOpen(true);
  };

  const handleSaleCompleted = (result: SaleResult) => {
    setCheckoutOpen(false);
    setCart([]);
    setCartOpen(false);
    setTicketResult(result);
  };

  const handleCashOpened = (_session: CashSession) => {
    setCashModalOpen(false);
    if (cashPurpose === "checkout") setCheckoutOpen(true);
  };

  const noResults = filteredProducts.length === 0;

  return (
    <div className="pos-surface flex h-dvh flex-col overflow-hidden">
      <header className="z-30 shrink-0 border-b border-ink/[0.06] bg-white/85 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6" style={{ paddingTop: "env(safe-area-inset-top)" }}>
          <div className="flex min-w-0 items-center gap-2">
            <Link
              href="/"
              aria-label="Volver al inicio"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-ink/[0.08] bg-white text-ink/55 transition hover:bg-stone-50 hover:text-ink"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden />
            </Link>
            <div className="min-w-0">
              <p className="font-display text-lg font-semibold leading-tight tracking-tight text-ink">Punto de venta</p>
              <p className="hidden text-[11px] font-medium text-ink/40 sm:block">Vende en segundos, incluso sin conexión</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!online ? (
              <span className="inline-flex h-10 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800">
                <WifiOff className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Sin conexión</span>
              </span>
            ) : null}
            {activeSession === undefined ? (
              <span className="h-10 w-32 animate-pulse rounded-full bg-stone-100" />
            ) : activeSession ? (
              <span className="inline-flex h-10 items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <Wallet className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">{activeSession.number}</span>
                <span className="sm:hidden">Caja</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setCashPurpose("open");
                  setCashModalOpen(true);
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-xs font-bold text-ink transition hover:bg-amber-300"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Abrir caja
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="shrink-0 border-b border-ink/[0.06] bg-white/70 px-4 py-3 backdrop-blur sm:px-5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink/30" aria-hidden />
              <input
                ref={searchRef}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Buscar o escanear…"
                aria-label="Buscar producto o escanear código"
                autoComplete="off"
                enterKeyHint="search"
                className="h-14 w-full rounded-2xl border border-ink/[0.09] bg-white pl-12 pr-24 text-base text-ink shadow-sm outline-none transition placeholder:text-ink/30 focus:border-forest-600 focus:ring-4 focus:ring-forest-700/10"
              />
              <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                {search ? (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => {
                      setSearch("");
                      searchRef.current?.focus();
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-xl text-ink/35 transition hover:bg-stone-100 hover:text-ink"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label="Escanear con la cámara"
                  onClick={() => setCameraOpen(true)}
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-forest-700 text-white transition hover:bg-forest-800 active:scale-95"
                >
                  <Camera className="h-5 w-5" aria-hidden />
                </button>
              </div>
            </div>
            <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                className={cn(
                  "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
                  categoryFilter === "all"
                    ? "border-forest-700 bg-forest-700 text-white"
                    : "border-ink/[0.07] bg-white text-ink/50 hover:border-forest-700/20 hover:text-ink",
                )}
              >
                Todos
                <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", categoryFilter === "all" ? "bg-white/15" : "bg-stone-100")}>
                  {catalog.products.length}
                </span>
              </button>
              {catalog.categories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setCategoryFilter(category.id)}
                  className={cn(
                    "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
                    categoryFilter === category.id
                      ? "border-forest-700 bg-forest-700 text-white"
                      : "border-ink/[0.07] bg-white text-ink/50 hover:border-forest-700/20 hover:text-ink",
                  )}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: category.color }} />
                  {category.name}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-32 pt-4 sm:px-5 lg:pb-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink/35">
                {filteredProducts.length} producto{filteredProducts.length === 1 ? "" : "s"}
              </p>
              {search || categoryFilter !== "all" ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setCategoryFilter("all");
                  }}
                  className="text-xs font-semibold text-forest-700 hover:underline"
                >
                  Limpiar filtros
                </button>
              ) : null}
            </div>

            {catalog.products.length === 0 ? (
              <EmptyState
                icon={<Package className="h-6 w-6" aria-hidden />}
                title="Aún no hay productos para vender"
                description="Crea tu primer producto en Inventario o carga los datos de demostración desde Ajustes."
                action={
                  <Link
                    href="/inventario"
                    className="inline-flex h-12 items-center gap-2 rounded-2xl bg-forest-700 px-5 text-sm font-semibold text-white"
                  >
                    Ir a inventario
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Link>
                }
              />
            ) : noResults ? (
              <EmptyState
                icon={<Search className="h-6 w-6" aria-hidden />}
                title="Sin resultados"
                description="Prueba con otro nombre, SKU o código de barras. También puedes escanear con la cámara."
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-3">
                {filteredProducts.map((product) => {
                  const presentations = presentationsByProduct.get(product.id) ?? [];
                  const totalBase = product.stockClosedBase + product.stockBulkBase;
                  const low = totalBase <= product.minStockBase;
                  const category = categoriesById.get(product.categoryId);
                  const baseLabel = baseUnitLabel(product.baseUnit);
                  const tracksSacks = presentations.some((presentation) => presentation.kind === "SACK");
                  const stockLabel = tracksSacks
                    ? `${product.stockSacksClosed} bulto${product.stockSacksClosed === 1 ? "" : "s"} · ${formatQty(product.stockBulkBase)} ${baseLabel} suelto`
                    : `${formatQty(totalBase)} ${baseLabel} ${totalBase === 1 ? "disponible" : "disponibles"}`;
                  const stockBadge = tracksSacks ? product.stockSacksClosed : totalBase;
                  return (
                    <article
                      key={product.id}
                      className="flex flex-col rounded-3xl border border-ink/[0.06] bg-white p-4 shadow-card transition hover:border-forest-700/15"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-ink/35">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: category?.color ?? "#0F5C4A" }} />
                            {category?.name ?? "Sin categoría"}
                          </p>
                          <h3 className="mt-1 text-[15px] font-bold leading-snug text-ink">{product.name}</h3>
                          <p className="mt-0.5 text-[11px] font-medium text-ink/35">{product.sku}</p>
                        </div>
                        {low ? <Badge tone="warning">Stock bajo</Badge> : null}
                      </div>

                      <div className="mt-3 flex items-center gap-2 rounded-2xl bg-stone-50 px-3 py-2.5 text-xs">
                        <Package className="h-3.5 w-3.5 shrink-0 text-forest-700" aria-hidden />
                        <span className="font-semibold text-ink/65">{stockLabel}</span>
                        <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-[10px] font-bold text-ink/35">
                          {formatQty(stockBadge, 0)}
                        </span>
                      </div>

                      <div className="mt-3 grid gap-2">
                        {presentations.map((presentation) => {
                          const isSack = presentation.kind === "SACK";
                          const unavailable = isSack
                            ? (catalog.sackCounts[presentation.id] ?? 0) <= 0
                            : totalBase <= 0;
                          return (
                            <button
                              key={presentation.id}
                              type="button"
                              disabled={unavailable}
                              onClick={() => {
                                void posSounds.play("scan", 0.25);
                                openPicker(product.id, presentation.id);
                              }}
                              className={cn(
                                "group flex min-h-[56px] w-full items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-left transition active:scale-[0.985]",
                                unavailable
                                  ? "cursor-not-allowed border-ink/[0.04] bg-stone-50/60 opacity-50"
                                  : isSack
                                    ? "border-forest-700/10 bg-forest-50/60 hover:border-forest-700/30 hover:bg-forest-50"
                                    : "border-amber-300/40 bg-amber-50/60 hover:border-amber-400/70 hover:bg-amber-50",
                              )}
                            >
                              <span className="min-w-0">
                                <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-ink/40">
                                  {isSack ? <Package className="h-3 w-3" aria-hidden /> : <Scale className="h-3 w-3" aria-hidden />}
                                  {presentation.name}
                                </span>
                                <span className="mt-0.5 block text-[15px] font-bold leading-none text-ink">
                                  {formatMoney(presentation.salePriceCents)}
                                  <span className="ml-1 text-[11px] font-medium text-ink/35">
                                    / {presentationUnitLabel(presentation.kind, presentation.name, product.baseUnit)}
                                  </span>
                                </span>
                              </span>
                              <span
                                className={cn(
                                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition",
                                  unavailable
                                    ? "bg-stone-200 text-ink/30"
                                    : isSack
                                      ? "bg-forest-700 text-white group-hover:bg-forest-800"
                                      : "bg-amber-400 text-ink group-hover:bg-amber-300",
                                )}
                              >
                                {unavailable ? <X className="h-4 w-4" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <aside className="hidden w-[404px] shrink-0 flex-col border-l border-ink/[0.06] bg-white/85 backdrop-blur-xl lg:flex">
          <div className="flex shrink-0 items-center justify-between border-b border-ink/[0.06] px-5 py-4">
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-forest-700" aria-hidden />
              <h2 className="font-display text-xl font-semibold text-ink">Carrito</h2>
              {cartCount > 0 ? <Badge tone="forest">{cartCount} línea{cartCount === 1 ? "" : "s"}</Badge> : null}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <CartLines lines={cartViews} onEdit={handleEditLine} onRemove={handleRemoveLine} />
          </div>
          <div className="shrink-0 border-t border-ink/[0.06] bg-stone-50/60 p-4">
            <CartSummary subtotalCents={subtotalCents} plan={cartPlan} planLoading={cartPlan === undefined} onCheckout={handleCheckout} />
          </div>
        </aside>
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/[0.08] bg-white/95 p-3 shadow-[0_-14px_40px_-24px_rgba(22,37,31,0.45)] backdrop-blur-xl lg:hidden"
        style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      >
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="flex h-16 w-full items-center gap-3 rounded-2xl bg-forest-700 px-4 text-left text-white shadow-[0_14px_28px_-18px_rgba(15,92,74,0.9)] transition active:scale-[0.99]"
        >
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10">
            <ShoppingCart className="h-5 w-5" aria-hidden />
            {cartCount > 0 ? (
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-ink">
                {cartCount}
              </span>
            ) : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-medium text-white/55">{cartCount > 0 ? `${cartCount} línea${cartCount === 1 ? "" : "s"} en el carrito` : "Carrito vacío"}</span>
            <span className="block font-display text-2xl font-semibold leading-tight tracking-tight">{formatMoney(subtotalCents)}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-3.5 py-2.5 text-sm font-bold text-ink">
            Ver carrito
            <ChevronRight className="h-4 w-4" aria-hidden />
          </span>
        </button>
      </div>

      {cartOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Carrito de venta">
          <button
            type="button"
            aria-label="Cerrar carrito"
            onClick={() => setCartOpen(false)}
            className="absolute inset-0 bg-ink/50 backdrop-blur-[3px]"
          />
          <div className="absolute inset-x-0 bottom-0 top-[max(0.75rem,env(safe-area-inset-top))] flex animate-slide-up flex-col overflow-hidden rounded-t-[2rem] bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-ink/[0.06] px-5 py-4">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-5 w-5 text-forest-700" aria-hidden />
                <h2 className="font-display text-xl font-semibold text-ink">Carrito</h2>
                {cartCount > 0 ? <Badge tone="forest">{cartCount} línea{cartCount === 1 ? "" : "s"}</Badge> : null}
              </div>
              <button
                type="button"
                aria-label="Cerrar carrito"
                onClick={() => setCartOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-2xl text-ink/45 transition hover:bg-ink/5 hover:text-ink"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <CartLines lines={cartViews} onEdit={handleEditLine} onRemove={handleRemoveLine} />
            </div>
            <div
              className="shrink-0 border-t border-ink/[0.06] bg-stone-50/70 p-4"
              style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            >
              <CartSummary
                subtotalCents={subtotalCents}
                plan={cartPlan}
                planLoading={cartPlan === undefined}
                onCheckout={handleCheckout}
              />
            </div>
          </div>
        </div>
      ) : null}

      <ProductPickerModal
        open={Boolean(picker) && Boolean(pickerProduct)}
        onClose={() => setPicker(null)}
        product={pickerProduct}
        presentations={pickerPresentations}
        sackCounts={catalog.sackCounts}
        cart={cart}
        editingIndex={picker?.editingIndex ?? null}
        initialPresentationId={picker?.presentationId ?? null}
        initialQuantity={picker?.initialQuantity ?? null}
        onConfirm={handleConfirmPick}
      />

      <CameraScanner open={cameraOpen} onClose={() => setCameraOpen(false)} onDetected={handleCameraDetected} />

      <OpenCashModal
        open={cashModalOpen}
        onClose={() => setCashModalOpen(false)}
        actor={actor}
        purpose={cashPurpose}
        onOpened={handleCashOpened}
      />

      {checkoutOpen && activeSession ? (
        <CheckoutModal
          open={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          lines={cartViews}
          actor={actor}
          cashSession={activeSession}
          business={business}
          onCompleted={handleSaleCompleted}
        />
      ) : null}

      <TicketModal
        open={Boolean(ticketResult)}
        onClose={() => setTicketResult(null)}
        result={ticketResult}
        business={business}
      />
    </div>
  );
}

export default function PosPage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  if (!can(user.role, "pos.sell")) return <AccessDenied />;
  return <PosScreen />;
}
