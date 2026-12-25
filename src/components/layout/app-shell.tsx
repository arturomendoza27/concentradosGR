"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BarChart3,
  ChevronRight,
  ClipboardList,
  Cloud,
  CloudOff,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Package,
  PackageCheck,
  RefreshCw,
  ScanBarcode,
  ScanLine,
  Settings,
  Wallet,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/domain/permissions";
import { can } from "@/lib/domain/permissions";
import { ROLE_LABELS } from "@/lib/domain/labels";
import type { Role } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useAppStore } from "@/lib/app-store";
import { useOnlineStatus } from "@/lib/hooks/use-online";
import { getPendingOutboxCount, syncNow } from "@/lib/sync/engine";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/format";
import { Logo, LogoMark } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

interface NavItem {
  href: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  permission?: Permission;
  description: string;
}

const OPERATION_NAV: NavItem[] = [
  { href: "/", label: "Inicio", shortLabel: "Inicio", icon: LayoutDashboard, description: "Resumen del día" },
  { href: "/pos", label: "Punto de venta", shortLabel: "POS", icon: ScanBarcode, permission: "pos.sell", description: "Cobra rápido, bulto o granel" },
  { href: "/inventario", label: "Inventario", shortLabel: "Inventario", icon: Package, description: "Productos, precios y kardex" },
  { href: "/pedidos", label: "Pedidos", shortLabel: "Pedidos", icon: ClipboardList, permission: "orders.manage", description: "Compras a proveedores" },
  { href: "/recepcion", label: "Recepción CMR", shortLabel: "Recibir", icon: PackageCheck, permission: "receipts.manage", description: "Lo que realmente llegó" },
  { href: "/ocr", label: "Facturas OCR", shortLabel: "OCR", icon: ScanLine, permission: "receipts.manage", description: "Digitaliza facturas de proveedor" },
  { href: "/caja", label: "Caja", shortLabel: "Caja", icon: Wallet, permission: "cash.manage", description: "Turnos, arqueo y cierre" },
];

const MANAGEMENT_NAV: NavItem[] = [
  { href: "/reportes", label: "Reportes", shortLabel: "Reportes", icon: BarChart3, permission: "reports.view", description: "Utilidad, cartera y auditoría" },
  { href: "/configuracion/whatsapp", label: "WhatsApp", shortLabel: "WhatsApp", icon: MessageCircle, permission: "settings.manage", description: "Baileys, Meta Cloud API y cola de envíos" },
  { href: "/ajustes", label: "Ajustes", shortLabel: "Ajustes", icon: Settings, permission: "settings.manage", description: "Negocio, PWA y sincronización" },
];

function allowed(items: NavItem[], role: Role): NavItem[] {
  return items.filter((item) => !item.permission || can(role, item.permission));
}

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function SyncStatus() {
  const user = useAuthStore((state) => state.user);
  const online = useOnlineStatus();
  const pending = useLiveQuery(() => getPendingOutboxCount(), []);
  const [syncing, setSyncing] = useState(false);
  const canSync = isSupabaseConfigured() && user?.mode === "supabase";

  const runSync = async (manual: boolean) => {
    if (!canSync || syncing) return;
    setSyncing(true);
    try {
      const result = await syncNow(manual);
      if (manual) {
        if (result.ok) {
          toast.success(`Sincronización lista: ${result.pushed} enviados, ${result.pulled} recibidos.`);
        } else {
          toast.error(result.error ?? "No se pudo sincronizar.");
        }
      }
    } catch (error) {
      if (manual) toast.error(error instanceof Error ? error.message : "No se pudo sincronizar.");
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (!canSync) return;
    void syncNow().catch(() => undefined);
    const onOnline = () => void syncNow().catch(() => undefined);
    window.addEventListener("online", onOnline);
    const interval = window.setInterval(() => {
      if (navigator.onLine) void syncNow().catch(() => undefined);
    }, 120_000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(interval);
    };
  }, [canSync]);

  if (!canSync) {
    return (
      <button
        type="button"
        onClick={() =>
          toast.info("Solo local: tus datos viven en este dispositivo. Configura Supabase para sincronizar.")
        }
        className="inline-flex h-10 items-center gap-2 rounded-full border border-ink/[0.07] bg-white/70 px-3 text-xs font-semibold text-ink/55 transition hover:bg-white"
        title="Los datos se guardan localmente (IndexedDB)"
      >
        <CloudOff className="h-4 w-4" aria-hidden />
        <span className="hidden sm:inline">Solo local</span>
      </button>
    );
  }

  const count = pending ?? 0;
  return (
    <div className="flex items-center gap-1.5">
      {!online ? (
        <span className="inline-flex h-10 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800">
          <WifiOff className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">Sin conexión</span>
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => void runSync(true)}
        disabled={syncing}
        title={count > 0 ? `${count} cambio(s) pendiente(s)` : "Todo sincronizado"}
        className={cn(
          "inline-flex h-10 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition disabled:opacity-60",
          count > 0
            ? "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
            : "border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-50",
        )}
      >
        {syncing ? (
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
        ) : count > 0 ? (
          <Cloud className="h-4 w-4" aria-hidden />
        ) : (
          <Cloud className="h-4 w-4" aria-hidden />
        )}
        <span className="hidden sm:inline">
          {syncing ? "Sincronizando…" : count > 0 ? `${count} pendiente${count === 1 ? "" : "s"}` : "Al día"}
        </span>
      </button>
    </div>
  );
}

function NavLink({
  item,
  active,
  onNavigate,
  compact = false,
}: {
  item: NavItem;
  active: boolean;
  onNavigate?: () => void;
  compact?: boolean;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        "group flex items-center gap-3 rounded-2xl text-sm font-semibold transition",
        compact ? "px-4 py-3" : "px-3 py-2.5",
        active ? "bg-forest-700 text-white shadow-[0_10px_22px_-14px_rgba(15,92,74,0.9)]" : "text-ink/60 hover:bg-ink/[0.04] hover:text-ink",
      )}
    >
      <Icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-amber-200" : "text-ink/40 group-hover:text-forest-700")} aria-hidden />
      <span className="flex-1 truncate">{item.label}</span>
      {active ? <ChevronRight className="h-4 w-4 text-white/40" aria-hidden /> : null}
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const business = useAppStore((state) => state.business);
  const router = useRouter();
  const online = useOnlineStatus();
  const [moreOpen, setMoreOpen] = useState(false);

  const role = user?.role ?? "CASHIER";
  const operation = allowed(OPERATION_NAV, role);
  const management = allowed(MANAGEMENT_NAV, role);
  const allNav = [...operation, ...management];

  if (pathname === "/pos" || pathname.startsWith("/pos/")) {
    return <>{children}</>;
  }

  const handleLogout = async () => {
    await logout();
    router.replace("/login");
  };

  const bottomCandidates = [
    allNav.find((item) => item.href === "/"),
    allNav.find((item) => item.href === "/pos"),
    allNav.find((item) => item.href === "/inventario"),
    allNav.find((item) => item.href === "/pedidos") ??
      allNav.find((item) => item.href === "/recepcion") ??
      allNav.find((item) => item.href === "/caja") ??
      allNav.find((item) => item.href === "/reportes"),
  ].filter(Boolean) as NavItem[];
  if (bottomCandidates.length < 4) {
    const used = new Set(bottomCandidates.map((item) => item.href));
    for (const item of allNav) {
      if (bottomCandidates.length >= 4) break;
      if (!used.has(item.href)) bottomCandidates.push(item);
    }
  }

  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[264px] flex-col border-r border-ink/[0.06] bg-white/75 backdrop-blur-xl lg:flex">
        <div className="px-5 pb-6 pt-6">
          <Link href="/" className="inline-flex" aria-label="Ir al inicio">
            <Logo />
          </Link>
        </div>
        <nav className="flex-1 space-y-6 overflow-y-auto px-3 pb-4" aria-label="Navegación principal">
          <div>
            <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-ink/30">Operación</p>
            <div className="space-y-1">
              {operation.map((item) => (
                <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} />
              ))}
            </div>
          </div>
          {management.length > 0 ? (
            <div>
              <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-ink/30">Gestión</p>
              <div className="space-y-1">
                {management.map((item) => (
                  <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} />
                ))}
              </div>
            </div>
          ) : null}
        </nav>
        <div className="border-t border-ink/[0.06] p-3">
          <div className="flex items-center gap-3 rounded-2xl bg-forest-50/70 p-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-700 text-sm font-bold text-amber-200">
              {initials(user?.name ?? "Usuario")}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-ink">{user?.name}</p>
              <p className="truncate text-[11px] font-medium text-ink/45">{ROLE_LABELS[role]}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-ink/40 transition hover:bg-white hover:text-danger"
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
            >
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between px-2 text-[10px] text-ink/35">
            <span className="inline-flex items-center gap-1.5">
              <span className={cn("h-1.5 w-1.5 rounded-full", online ? "bg-emerald-500" : "bg-amber-500")} />
              {online ? "En línea" : "Sin conexión"}
            </span>
            <span className="truncate pl-2">Datos locales seguros</span>
          </div>
        </div>
      </aside>

      <div className="lg:pl-[264px]">
        <header className="sticky top-0 z-30 border-b border-ink/[0.06] bg-cream/80 backdrop-blur-xl">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6 lg:px-8" style={{ paddingTop: "env(safe-area-inset-top)" }}>
            <div className="min-w-0 lg:hidden">
              <Link href="/" className="inline-flex items-center gap-2" aria-label="Ir al inicio">
                <LogoMark size="sm" />
                <span className="font-display text-lg font-semibold tracking-tight text-ink">
                  Concentrados<span className="text-amber-500">GR</span>
                </span>
              </Link>
            </div>
            <div className="hidden min-w-0 lg:block">
              <p className="truncate font-display text-lg font-semibold leading-tight text-ink">{business.name}</p>
              <p className="mt-0.5 truncate text-xs text-ink/45">
                {business.slogan} · {business.city}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SyncStatus />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1500px] px-4 pb-bottom-nav pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-7">
          {children}
        </main>
      </div>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-ink/[0.07] bg-white/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
        aria-label="Navegación móvil"
      >
        <div className="mx-auto grid h-[68px] max-w-lg grid-cols-5 items-stretch">
          {bottomCandidates.map((item) => {
            const Icon = item.icon;
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition",
                  active ? "text-forest-800" : "text-ink/40",
                )}
              >
                {active ? <span className="absolute top-0 h-0.5 w-8 rounded-full bg-forest-700" /> : null}
                <Icon className={cn("h-[22px] w-[22px]", active ? "text-forest-700" : "text-ink/40")} strokeWidth={active ? 2.1 : 1.8} aria-hidden />
                <span className="max-w-full truncate">{item.shortLabel ?? item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className="flex flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold text-ink/40 transition hover:text-forest-700"
            aria-label="Abrir más opciones"
          >
            <MoreHorizontal className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden />
            <span>Más</span>
          </button>
        </div>
      </nav>

      <Modal
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="Menú"
        description={`${business.name} · ${ROLE_LABELS[role]}`}
        size="sm"
        footer={
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-ink/10 bg-white text-sm font-semibold text-ink/65 transition hover:border-red-200 hover:bg-red-50 hover:text-danger"
          >
            <LogOut className="h-4 w-4" aria-hidden />
            Cerrar sesión
          </button>
        }
      >
        <div className="space-y-1.5">
          {allNav.map((item) => (
            <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} onNavigate={() => setMoreOpen(false)} compact />
          ))}
        </div>
        <div className="mt-5 flex items-center gap-3 rounded-2xl bg-stone-50 p-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-forest-700 text-sm font-bold text-amber-200">
            {initials(user?.name ?? "Usuario")}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-ink">{user?.name}</p>
            <p className="truncate text-xs text-ink/45">{user?.email ?? ROLE_LABELS[role]}</p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
