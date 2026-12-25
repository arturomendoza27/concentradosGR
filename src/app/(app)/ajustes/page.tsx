"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Cloud,
  Download,
  Info,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useAppStore } from "@/lib/app-store";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { useOnlineStatus } from "@/lib/hooks/use-online";
import { can } from "@/lib/domain/permissions";
import { errorMessage } from "@/lib/domain/errors";
import { isDemoSeedEnabled, resetDemoData } from "@/lib/db/seed";
import { getLastSyncAt, getPendingOutboxCount, syncNow } from "@/lib/sync/engine";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { formatBytes } from "@/lib/files";
import { formatDateTime } from "@/lib/format";
import type { BusinessSettings } from "@/lib/domain/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { PermissionDenied } from "@/components/auth/permission-denied";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const CURRENCIES = ["COP", "MXN", "PEN", "CLP", "ARS", "USD", "EUR", "GTQ", "DOP", "BOB"];
const LOCALES = ["es-CO", "es-MX", "es-PE", "es-CL", "es-AR", "es-EC", "es-GT", "es-DO", "es-419"];

function SettingsWorkspace() {
  const business = useAppStore((state) => state.business);
  const updateBusiness = useAppStore((state) => state.updateBusiness);
  const refreshStore = useAppStore((state) => state.refresh);
  const user = useAuthStore((state) => state.user);
  const actor = useActor();
  const online = useOnlineStatus();
  const [form, setForm] = useState<BusinessSettings>(business);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [swReady, setSwReady] = useState<boolean | null>(null);
  const [storage, setStorage] = useState<{ usage?: number; quota?: number } | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pending = useLiveQuery(() => getPendingOutboxCount(), []);
  const lastSyncAt = useLiveQuery(() => getLastSyncAt(), []);
  const canSync = isSupabaseConfigured() && user?.mode === "supabase";

  useEffect(() => {
    setForm(business);
  }, [business]);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    const installed = () => setInstallPrompt(null);
    window.addEventListener("appinstalled", installed);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then((registration) => setSwReady(Boolean(registration.active)))
        .catch(() => setSwReady(false));
    } else {
      setSwReady(false);
    }
    navigator.storage?.estimate?.().then((estimate) => setStorage({ usage: estimate.usage, quota: estimate.quota })).catch(() => undefined);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  const patch = (value: Partial<BusinessSettings>) => setForm((current) => ({ ...current, ...value }));

  const handleLogo = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("El logo debe ser una imagen.");
      return;
    }
    if (file.size > 350 * 1024) {
      toast.error("El logo no puede superar 350 KB. Usa una imagen más liviana.");
      return;
    }
    setLogoBusy(true);
    const reader = new FileReader();
    reader.onload = () => {
      patch({ logoDataUrl: typeof reader.result === "string" ? reader.result : null });
      setLogoBusy(false);
    };
    reader.onerror = () => {
      toast.error("No se pudo leer la imagen.");
      setLogoBusy(false);
    };
    reader.readAsDataURL(file);
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleSave = async () => {
    if (!actor || saving) return;
    if (!form.name.trim()) {
      setError("El nombre del negocio es obligatorio.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateBusiness({ ...form, name: form.name.trim(), whatsapp: form.whatsapp.trim(), phone: form.phone.trim() }, actor);
      toast.success("Ajustes guardados. Los próximos documentos usarán estos datos.");
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      // Settings has an explicit "sync now" affordance: force retry past backoff.
      const result = await syncNow(true);
      if (result.ok) toast.success(`Sincronizado: ${result.pushed} enviados, ${result.pulled} recibidos.`);
      else toast.error(result.error ?? "No se pudo sincronizar.");
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setSyncing(false);
    }
  };

  const handleReset = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await resetDemoData();
      await refreshStore();
      toast.success("Datos de demostración restablecidos.");
      setResetOpen(false);
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setResetting(false);
    }
  };

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") toast.success("Aplicación instalada.");
    setInstallPrompt(null);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Configuración"
        title="Ajustes"
        description="Datos del negocio para tickets y pedidos, logo, PWA, sincronización y datos de demostración."
      />

      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Datos del negocio" description="Aparecen en tickets, pedidos a proveedores y mensajes de WhatsApp." />
            <div className="space-y-4 p-5 pt-3 sm:p-6 sm:pt-3">
              {error ? <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p> : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nombre del negocio" required className="sm:col-span-2">
                  <Input value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder="ConcentradosGR" />
                </Field>
                <Field label="Eslogan" className="sm:col-span-2">
                  <Input value={form.slogan} onChange={(event) => patch({ slogan: event.target.value })} placeholder="Concentrados, insumos y aves" />
                </Field>
                <Field label="NIT / RUC / identificación fiscal">
                  <Input value={form.taxId} onChange={(event) => patch({ taxId: event.target.value })} />
                </Field>
                <Field label="Ciudad">
                  <Input value={form.city} onChange={(event) => patch({ city: event.target.value })} />
                </Field>
                <Field label="Dirección" className="sm:col-span-2">
                  <Input value={form.address} onChange={(event) => patch({ address: event.target.value })} />
                </Field>
                <Field label="Teléfono">
                  <Input value={form.phone} onChange={(event) => patch({ phone: event.target.value })} inputMode="tel" />
                </Field>
                <Field label="WhatsApp del negocio" hint="Se usa en el QR de los tickets. Con indicativo del país.">
                  <Input value={form.whatsapp} onChange={(event) => patch({ whatsapp: event.target.value })} inputMode="tel" />
                </Field>
                <Field label="Correo">
                  <Input value={form.email} onChange={(event) => patch({ email: event.target.value })} inputMode="email" />
                </Field>
                <Field label="Moneda">
                  <Select value={form.currency} onChange={(event) => patch({ currency: event.target.value })}>
                    {CURRENCIES.map((currency) => (
                      <option key={currency} value={currency}>
                        {currency}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Formato regional">
                  <Select value={form.locale} onChange={(event) => patch({ locale: event.target.value })}>
                    {LOCALES.map((locale) => (
                      <option key={locale} value={locale}>
                        {locale}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Nota al pie del ticket" className="sm:col-span-2">
                  <Input value={form.ticketFooter} onChange={(event) => patch({ ticketFooter: event.target.value })} />
                </Field>
              </div>
              <div className="flex justify-end">
                <Button variant="primary" loading={saving} onClick={() => void handleSave()} leftIcon={<Save className="h-4 w-4" aria-hidden />}>
                  Guardar ajustes
                </Button>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Logo para documentos" description="Se usa en la imagen de pedidos, tickets y en la cabecera de la app. PNG o JPG, máximo 350 KB." />
            <div className="flex flex-col items-start gap-4 p-5 pt-3 sm:flex-row sm:items-center sm:p-6 sm:pt-3">
              <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-ink/[0.06] bg-stone-50">
                {form.logoDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={form.logoDataUrl} alt="Logo del negocio" className="h-full w-full object-contain p-2" />
                ) : (
                  <span className="font-display text-3xl font-semibold text-forest-700">GR</span>
                )}
              </div>
              <div className="flex-1">
                <p className="text-sm leading-relaxed text-ink/50">
                  Si no subes un logo, los documentos usan un sello gráfico con la marca. Un logo con fondo transparente se ve mejor.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-2xl border border-ink/10 bg-white px-4 text-sm font-semibold text-forest-700 transition hover:bg-forest-50">
                    <Download className="h-4 w-4" aria-hidden />
                    {logoBusy ? "Leyendo…" : form.logoDataUrl ? "Cambiar logo" : "Subir logo"}
                    <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(event) => handleLogo(event.target.files?.[0] ?? null)} />
                  </label>
                  {form.logoDataUrl ? (
                    <button
                      type="button"
                      onClick={() => patch({ logoDataUrl: null })}
                      className="inline-flex h-11 items-center gap-2 rounded-2xl px-3 text-sm font-semibold text-ink/40 transition hover:bg-red-50 hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Quitar
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Sincronización"
              description="La cola local guarda cada cambio. Supabase recibe y devuelve los datos cuando hay conexión."
              action={<Badge tone={canSync && online ? "success" : "neutral"}>{canSync ? (online ? "Configurada" : "Sin internet") : "Solo local"}</Badge>}
            />
            <div className="p-5 pt-3 sm:p-6 sm:pt-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Cambios pendientes</p>
                  <p className="mt-1 font-display text-2xl font-semibold text-ink">{pending ?? 0}</p>
                </div>
                <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Última sincronización</p>
                  <p className="mt-1 text-sm font-semibold text-ink">{lastSyncAt ? formatDateTime(lastSyncAt) : "—"}</p>
                </div>
              </div>
              {canSync ? (
                <Button
                  variant="primary"
                  className="mt-4"
                  fullWidth
                  loading={syncing}
                  leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
                  onClick={() => void handleSync()}
                >
                  Sincronizar ahora
                </Button>
              ) : (
                <p className="mt-4 rounded-2xl bg-stone-50 px-3.5 py-3 text-xs leading-relaxed text-ink/45">
                  Estás en modo local. Configura <code className="rounded bg-white px-1 py-0.5">NEXT_PUBLIC_SUPABASE_URL</code>{" "}
                  y <code className="rounded bg-white px-1 py-0.5">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>, aplica las migraciones y
                  entra con un usuario de Supabase para activar la sincronización multiusuario.
                </p>
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-ink/35">
                Los datos de demostración nunca se envían al servidor. El historial de ventas, kardex y caja se conserva en este dispositivo aunque no haya conexión.
              </p>
            </div>
          </Card>

          <Card>
            <CardHeader title="Aplicación instalable (PWA)" description="Instálala en el celular o la tablet para abrirla sin barra del navegador." />
            <div className="space-y-3 p-5 pt-3 sm:p-6 sm:pt-3">
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-stone-50 px-3.5 py-3">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink/65">
                  <Smartphone className="h-4 w-4 text-forest-700" aria-hidden />
                  Service worker
                </span>
                <Badge tone={swReady ? "success" : swReady === false ? "warning" : "neutral"}>
                  {swReady ? "Activo" : swReady === false ? "No activo" : "Verificando"}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-stone-50 px-3.5 py-3 text-sm">
                <span className="font-semibold text-ink/65">Almacenamiento local</span>
                <span className="text-xs text-ink/45">
                  {storage?.usage ? formatBytes(storage.usage) : "—"}
                  {storage?.quota ? ` de ${formatBytes(storage.quota)}` : ""}
                </span>
              </div>
              {installPrompt ? (
                <Button variant="amber" fullWidth leftIcon={<Download className="h-4 w-4" aria-hidden />} onClick={() => void handleInstall()}>
                  Instalar ConcentradosGR
                </Button>
              ) : (
                <p className="text-xs leading-relaxed text-ink/40">
                  En Android: menú del navegador → Instalar app. En iPhone: Compartir → Agregar a pantalla de inicio.
                  El service worker solo se activa en la versión publicada (no en desarrollo).
                </p>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="WhatsApp"
              description="Compartir por wa.me, dispositivo vinculado con Baileys y cola offline."
              action={<Badge tone={process.env.NEXT_PUBLIC_WHATSAPP_ENABLED === "true" ? "success" : "neutral"}>{process.env.NEXT_PUBLIC_WHATSAPP_ENABLED === "true" ? "Vinculable" : "Opcional"}</Badge>}
            />
            <div className="space-y-2.5 p-5 pt-3 text-xs leading-relaxed text-ink/50 sm:p-6 sm:pt-3">
              <p className="flex items-start gap-2">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Los pedidos, tickets y recordatorios siempre se pueden compartir con enlaces <code className="rounded bg-stone-100 px-1">wa.me</code> y la Web Share API como respaldo manual.
              </p>
              <p className="flex items-start gap-2">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Si la integración está habilitada, puedes vincular el WhatsApp del negocio por QR y enviar desde la cola offline, incluso si el teléfono no tiene conexión en ese momento.
              </p>
              <Link
                href="/configuracion/whatsapp"
                className="mt-1 inline-flex h-11 items-center gap-2 rounded-2xl border border-forest-700/15 bg-forest-50 px-4 text-sm font-semibold text-forest-800 transition hover:bg-forest-100"
              >
                <MessageCircle className="h-4 w-4" aria-hidden />
                Configurar WhatsApp vinculado
              </Link>
            </div>
          </Card>

          {isDemoSeedEnabled() ? (
            <Card>
              <CardHeader title="Datos de demostración" description="Borra todo el contenido local y vuelve a cargar los ejemplos de la tienda." />
              <div className="p-5 pt-3 sm:p-6 sm:pt-3">
                <p className="rounded-2xl bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900/80">
                  Esta acción elimina productos, ventas, pedidos, caja y facturas de este dispositivo. No se puede deshacer.
                </p>
                <Button variant="secondary" className="mt-3" leftIcon={<RotateCcw className="h-4 w-4" aria-hidden />} onClick={() => setResetOpen(true)}>
                  Restablecer datos demo
                </Button>
              </div>
            </Card>
          ) : null}

          <div className="rounded-3xl border border-ink/[0.06] bg-white/60 p-5 text-xs leading-relaxed text-ink/40">
            <p className="flex items-center gap-2 font-bold text-ink/55">
              <Info className="h-3.5 w-3.5" aria-hidden />
              ConcentradosGR v0.1.0
            </p>
            <p className="mt-2">
              PWA offline-first con IndexedDB, kardex dual bulto/granel, POS, CMR, OCR, caja y reportes. Guarda este dispositivo
              como fuente de verdad cuando no haya internet y sincroniza cuando vuelva la conexión.
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={handleReset}
        title="¿Restablecer todos los datos demo?"
        description="Se borrarán todos los datos locales de este dispositivo y se cargarán de nuevo los ejemplos. Las ventas reales que hayas registrado también se perderán."
        confirmLabel="Sí, borrar y recargar"
        tone="danger"
        loading={resetting}
      />
    </div>
  );
}

export default function SettingsPage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  if (!can(user.role, "settings.manage")) {
    return (
      <PermissionDenied
        title="Solo el dueño puede cambiar los ajustes"
        description="La configuración del negocio, la sincronización y los datos de demostración están reservados para administradores."
      />
    );
  }
  return <SettingsWorkspace />;
}
