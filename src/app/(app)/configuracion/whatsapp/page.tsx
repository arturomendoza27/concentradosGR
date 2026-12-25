"use client";

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  History,
  Loader2,
  MessageCircle,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { useAuthStore } from "@/lib/auth/auth-store";
import { can } from "@/lib/domain/permissions";
import {
  isBaileysEnabled,
  isMetaEnabled,
  isWhatsAppEnabled,
  saveWhatsAppConfig,
} from "@/lib/whatsapp/api";
import { useWhatsAppConfig } from "@/lib/whatsapp/use-whatsapp-config";
import { MetaSettingsPanel } from "@/components/whatsapp/meta-settings-panel";
import { WHATSAPP_PROVIDER_LABELS } from "@/lib/whatsapp/labels";
import type { WhatsAppProvider } from "@/lib/whatsapp/types";
import { cn } from "@/lib/utils";
import {
  drainWhatsAppQueue,
  refreshWhatsAppDeliveryStatuses,
  removeWhatsAppQueueItem,
  retryWhatsAppQueueItem,
} from "@/lib/whatsapp/whatsappService";
import {
  WHATSAPP_KIND_LABELS,
  WHATSAPP_LOG_LABELS,
  WHATSAPP_LOG_TONES,
  WHATSAPP_PURPOSE_LABELS,
  WHATSAPP_QUEUE_LABELS,
  WHATSAPP_QUEUE_TONES,
  WHATSAPP_RECIPIENT_LABELS,
  WHATSAPP_SESSION_LABELS,
  WHATSAPP_SESSION_TONES,
} from "@/lib/whatsapp/labels";
import { useWhatsAppSession } from "@/lib/whatsapp/use-whatsapp-session";
import { formatDateTime } from "@/lib/format";
import type { WhatsAppQueueItem } from "@/lib/whatsapp/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/modal";
import { BackLink, EmptyState, PageHeader } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { PermissionDenied } from "@/components/auth/permission-denied";
import { WhatsAppLinkModal } from "@/components/whatsapp/whatsapp-link-modal";

function skippedMessage(reason: string | undefined): string {
  switch (reason) {
    case "offline":
      return "No hay conexión. La cola se procesará cuando vuelva la red.";
    case "disabled":
      return "La integración de WhatsApp no está habilitada en este build.";
    case "disconnected":
    case "logged_out":
    case "error":
    case "waiting_qr":
      return "WhatsApp no está conectado. Vincula el dispositivo o revisa la sesión.";
    default:
      return "El envío espera a que el WhatsApp del negocio esté conectado.";
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "No se pudo procesar la cola de WhatsApp.";
}

function SetupInstructions() {
  return (
    <Card>
      <CardHeader
        title="Integración deshabilitada en este build"
        description="La PWA se compila sin proveedores de WhatsApp activos. El código de Baileys, Meta Cloud API y la cola ya está incluido; solo falta configurar las banderas y credenciales."
      />
      <div className="space-y-4 p-5 pt-3 text-sm leading-relaxed text-ink/60 sm:p-6 sm:pt-3">
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            Aplica las migraciones <code className="rounded bg-stone-100 px-1">0002_whatsapp.sql</code> y{" "}
            <code className="rounded bg-stone-100 px-1">0003_whatsapp_meta.sql</code>.
          </li>
          <li>
            <strong>Baileys:</strong> despliega <code className="rounded bg-stone-100 px-1">wa-bridge</code> con su volumen
            persistente y define <code className="rounded bg-stone-100 px-1">WA_BRIDGE_URL</code>,{" "}
            <code className="rounded bg-stone-100 px-1">WA_BRIDGE_TOKEN</code> y{" "}
            <code className="rounded bg-stone-100 px-1">NEXT_PUBLIC_WHATSAPP_ENABLED=true</code>.
          </li>
          <li>
            <strong>Meta:</strong> crea la app y la WABA en Meta for Developers, define{" "}
            <code className="rounded bg-stone-100 px-1">NEXT_PUBLIC_META_WHATSAPP_ENABLED=true</code>,{" "}
            <code className="rounded bg-stone-100 px-1">SUPABASE_SERVICE_ROLE_KEY</code> y{" "}
            <code className="rounded bg-stone-100 px-1">ENCRYPTION_KEY</code>, y vuelve a desplegar.
          </li>
          <li>
            En esta pantalla configura el proveedor y activa el modo. Baileys usa QR; Meta usa webhook, plantillas aprobadas y la
            ventana de 24 h.
          </li>
        </ol>
        <pre className="overflow-x-auto rounded-2xl bg-ink p-4 text-xs leading-relaxed text-white/85">{`# Next.js / Vercel (servidor)
WA_BRIDGE_URL=https://wa-bridge.tu-dominio.com
WA_BRIDGE_TOKEN=<mismo token que usa el bridge>
NEXT_PUBLIC_WHATSAPP_ENABLED=true

# Meta Cloud API (oficial)
NEXT_PUBLIC_META_WHATSAPP_ENABLED=true
SUPABASE_SERVICE_ROLE_KEY=<service role del proyecto>
ENCRYPTION_KEY=<clave de 32 bytes en base64>
META_GRAPH_VERSION=v27.0

# Solo para pruebas locales sin Supabase
WA_DEV_ALLOW_UNAUTHENTICATED=true`}</pre>
        <p className="text-xs leading-relaxed text-ink/40">
          El token del puente es un secreto de servidor: no debe llevar el prefijo <code className="rounded bg-stone-100 px-1">NEXT_PUBLIC_</code>. La PWA nunca lo recibe; el proxy de Next.js lo inyecta después de verificar la sesión de Supabase. Los secretos de Meta tampoco se exponen: se cifran en Supabase y solo se descifran en el servidor.
        </p>
      </div>
    </Card>
  );
}

function WhatsAppWorkspace() {
  const enabled = isWhatsAppEnabled();
  const baileysEnabled = isBaileysEnabled();
  const metaEnabled = isMetaEnabled();
  const { config, loading: configLoading, error: configError, refresh: refreshConfig, setConfig } =
    useWhatsAppConfig(enabled);
  const [view, setView] = useState<WhatsAppProvider>(baileysEnabled ? "baileys" : "meta");
  const [viewTouched, setViewTouched] = useState(false);
  const [modeToActivate, setModeToActivate] = useState<WhatsAppProvider | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const { session, loading, error, pairing, streamConnected, refresh, requestQr, cancelPairing, logout } =
    useWhatsAppSession({ enabled: enabled && baileysEnabled });

  useEffect(() => {
    if (!config || viewTouched) return;
    const preferred: WhatsAppProvider =
      config.mode === "meta"
        ? metaEnabled
          ? "meta"
          : "baileys"
        : baileysEnabled
          ? "baileys"
          : "meta";
    setView(preferred);
  }, [config, viewTouched, metaEnabled, baileysEnabled]);

  const queue = useLiveQuery(
    () => db.whatsappQueue.orderBy("createdAt").reverse().limit(30).toArray(),
    [],
  );
  const logs = useLiveQuery(
    () => db.whatsappLogs.orderBy("createdAt").reverse().limit(20).toArray(),
    [],
  );
  const counts = useLiveQuery(async () => {
    const [queued, failed, sent] = await Promise.all([
      db.whatsappQueue.where("status").equals("queued").count(),
      db.whatsappQueue.where("status").equals("failed").count(),
      db.whatsappQueue.where("status").equals("sent").count(),
    ]);
    return { queued, failed, sent };
  }, []);
  const contacts = useLiveQuery(() => db.contacts.toArray(), []);
  const contactSummary = contacts
    ? {
        customers: contacts.filter((contact) => contact.type === "customer").length,
        optInCustomers: contacts.filter((contact) => contact.type === "customer" && contact.whatsappOptIn).length,
        suppliers: contacts.filter((contact) => contact.type === "supplier").length,
      }
    : null;

  const openLink = () => {
    setLinkOpen(true);
    if (session?.status !== "connected") void requestQr();
  };

  const closeLink = () => {
    setLinkOpen(false);
    if (pairing) void cancelPairing();
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshConfig(),
        ...(baileysEnabled ? [refresh()] : []),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const requestModeActivation = (mode: WhatsAppProvider) => {
    if (config?.mode === mode) return;
    setModeToActivate(mode);
  };

  const handleModeConfirm = async () => {
    if (!modeToActivate || switchingMode) return;
    const mode = modeToActivate;
    setSwitchingMode(true);
    try {
      const next = await saveWhatsAppConfig({ mode });
      setConfig(next);
      setView(mode);
      setViewTouched(true);
      setModeToActivate(null);
      toast.success(`Proveedor activo: ${WHATSAPP_PROVIDER_LABELS[mode]}.`);
    } catch (caught) {
      toast.error(errorText(caught));
      setModeToActivate(null);
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      toast.success("Sesión de WhatsApp cerrada. Generando un código QR nuevo…");
      if (linkOpen) await requestQr();
    } catch {
      // The hook exposes the error in the modal and status card.
    }
  };

  const handleProcess = async () => {
    if (processing) return;
    setProcessing(true);
    try {
      const result = await drainWhatsAppQueue(true);
      if (result.error) {
        toast.error(result.error);
      } else if (result.skipped) {
        toast.info(skippedMessage(result.skipped));
      } else if (result.processed === 0) {
        toast.info(result.queued > 0 ? "No hay envíos listos para procesar." : "La cola está vacía.");
      } else {
        toast.success(`Cola procesada: ${result.sent} enviado(s), ${result.failed} fallido(s).`);
      }
      if (result.sent > 0) void refreshWhatsAppDeliveryStatuses();
    } catch (caught) {
      toast.error(errorText(caught));
    } finally {
      setProcessing(false);
    }
  };

  const handleRetry = async (job: WhatsAppQueueItem) => {
    if (retryingId) return;
    setRetryingId(job.id);
    try {
      await retryWhatsAppQueueItem(job.id);
      toast.info("Envío reprogramado. Se intentará de nuevo por el proveedor activo.");
    } catch (caught) {
      toast.error(errorText(caught));
    } finally {
      setRetryingId(null);
    }
  };

  const handleRemove = async () => {
    if (!removeId || removing) return;
    setRemoving(true);
    try {
      await removeWhatsAppQueueItem(removeId);
      setRemoveId(null);
      toast.success("Envío quitado de la cola local.");
    } catch (caught) {
      toast.error(errorText(caught));
    } finally {
      setRemoving(false);
    }
  };

  if (!enabled) {
    return (
      <div>
        <BackLink href="/ajustes">Ajustes</BackLink>
        <PageHeader
          eyebrow="Configuración"
          title="WhatsApp"
          description="Elige entre la conexión por QR de Baileys o la WhatsApp Business Cloud API oficial de Meta para tickets, pedidos, CMR y recordatorios."
        />
        <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
          <SetupInstructions />
          <Card>
            <CardHeader title="Antes de activarlo" />
            <div className="space-y-3 p-5 pt-3 text-xs leading-relaxed text-ink/50 sm:p-6 sm:pt-3">
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                Baileys conecta el WhatsApp por el protocolo de WhatsApp Web. No es una integración oficial de Meta y
                usarlo implica riesgo de restricción de la cuenta.
              </p>
              <p className="flex items-start gap-2">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Recomendación: una cuenta de WhatsApp dedicada al negocio, nunca la cuenta personal principal.
              </p>
              <p className="flex items-start gap-2">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                El envío se limita a 20 mensajes por minuto por usuario. La cola local respeta los reintentos y evita
                ráfagas accidental.
              </p>
              <p className="flex items-start gap-2">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Meta Cloud API es la conexión oficial. Requiere WABA, número registrado, webhook y plantillas aprobadas
                para mensajes proactivos. Meta cobra según la categoría y el país; la facturación no se gestiona aquí.
              </p>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  const status = session?.status ?? "disconnected";
  const connected = status === "connected";
  const initialLoading = loading && !session;

  return (
    <div>
      <BackLink href="/ajustes">Ajustes</BackLink>
      <PageHeader
        eyebrow="Configuración"
        title="WhatsApp"
        description="Elige el proveedor y gestiona la cola de tickets, pedidos, CMR y recordatorios. Solo un proveedor está activo a la vez."
        actions={
          <Button
            variant="secondary"
            loading={refreshing}
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
            onClick={() => void handleRefresh()}
          >
            Actualizar
          </Button>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        {(["baileys", "meta"] as const).map((provider) => {
          const available = provider === "baileys" ? baileysEnabled : metaEnabled;
          const selected = view === provider;
          const activeMode = config?.mode === provider;
          const Icon = provider === "baileys" ? QrCode : Cloud;
          return (
            <button
              key={provider}
              type="button"
              disabled={!available}
              aria-pressed={selected}
              onClick={() => {
                setView(provider);
                setViewTouched(true);
              }}
              className={cn(
                "flex items-start gap-3 rounded-3xl border p-4 text-left transition",
                selected
                  ? "border-forest-700/25 bg-forest-50/60 shadow-[0_16px_35px_-28px_rgba(15,92,74,0.7)]"
                  : "border-ink/[0.07] bg-white hover:border-forest-700/20",
                !available && "cursor-not-allowed opacity-55",
              )}
            >
              <span
                className={cn(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl",
                  selected ? "bg-forest-700 text-white" : "bg-forest-50 text-forest-700",
                )}
              >
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-ink">
                    {provider === "baileys" ? "Conexión por QR (Baileys)" : "Conexión oficial Meta (Cloud API)"}
                  </span>
                  {activeMode ? (
                    <Badge tone="success" dot>
                      Activo
                    </Badge>
                  ) : null}
                  {!available ? <Badge tone="neutral">No habilitado</Badge> : null}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-ink/45">
                  {provider === "baileys"
                    ? "Dispositivo vinculado. No es la API oficial de Meta y tiene riesgo de restricción."
                    : "API oficial de Meta. Webhook, plantillas aprobadas, ventana de 24 h y costos por mensaje."}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {config && view !== config.mode ? (
        <div className="mb-6 flex flex-col gap-3 rounded-3xl border border-amber-200 bg-amber-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-bold text-amber-950">
              Proveedor activo: {WHATSAPP_PROVIDER_LABELS[config.mode]}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-900/70">
              Estás configurando {WHATSAPP_PROVIDER_LABELS[view]}. Los mensajes nuevos y los que sigan en cola se
              enviarán por el proveedor activo hasta que lo cambies.
              {view === "meta" && !config.meta.configured
                ? " Guarda y prueba las credenciales de Meta para poder activarlo."
                : ""}
            </p>
          </div>
          <Button
            variant="secondary"
            loading={switchingMode}
            disabled={
              view === "meta" ? !metaEnabled || !config.meta.configured : !baileysEnabled
            }
            onClick={() => requestModeActivation(view)}
          >
            Activar {view === "meta" ? "Meta" : "Baileys"}
          </Button>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
        <div className="space-y-6">
          {view === "baileys" ? (
            baileysEnabled ? (
              <Card>
                <CardHeader
                  title="Sesión de WhatsApp"
              description="El puente mantiene la sesión en un volumen persistente; la PWA solo ve el estado y el QR de vinculación."
              action={<Badge tone={WHATSAPP_SESSION_TONES[status]} dot>{WHATSAPP_SESSION_LABELS[status]}</Badge>}
            />
            <div className="p-5 pt-3 sm:p-6 sm:pt-3">
              {initialLoading ? (
                <div className="flex items-center gap-3 rounded-2xl bg-stone-50 px-4 py-5 text-sm text-ink/45">
                  <Loader2 className="h-5 w-5 animate-spin text-forest-700" aria-hidden />
                  Consultando la sesión de WhatsApp…
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-forest-50 text-forest-700">
                      {connected ? (
                        <CheckCircle2 className="h-6 w-6" aria-hidden />
                      ) : status === "waiting_qr" || status === "connecting" ? (
                        <QrCode className="h-6 w-6" aria-hidden />
                      ) : status === "error" || status === "logged_out" ? (
                        <AlertTriangle className="h-6 w-6" aria-hidden />
                      ) : (
                        <MessageCircle className="h-6 w-6" aria-hidden />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-bold text-ink">
                        {connected
                          ? session?.phoneNumber
                            ? `Conectado como ${session.phoneNumber}`
                            : "WhatsApp conectado"
                          : WHATSAPP_SESSION_LABELS[status]}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-ink/50">
                        {connected
                          ? session?.pushName
                            ? `${session.pushName} · dispositivo vinculado`
                            : "Dispositivo vinculado y listo para enviar."
                          : status === "waiting_qr"
                            ? "El QR está disponible en la ventana de vinculación."
                            : status === "connecting"
                              ? "Estableciendo la conexión con WhatsApp. Si no hay sesión vinculada, se pedirá un QR."
                              : status === "logged_out"
                                ? "La sesión se cerró desde WhatsApp. Vuelve a vincular con un QR nuevo."
                                : status === "error"
                                  ? "La conexión necesita atención antes de poder enviar."
                                  : "Aún no hay una cuenta de WhatsApp vinculada."}
                      </p>
                    </div>
                  </div>

                  {session?.lastError ? (
                    <p className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      {session.lastError}
                    </p>
                  ) : null}
                  {error ? (
                    <p className="mt-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      {error}
                    </p>
                  ) : null}

                  {connected ? (
                    <div className="mt-4 grid gap-2 sm:grid-cols-3">
                      <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Número</p>
                        <p className="mt-1 text-sm font-semibold text-ink">{session?.phoneNumber ?? "—"}</p>
                      </div>
                      <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Perfil</p>
                        <p className="mt-1 truncate text-sm font-semibold text-ink">{session?.pushName ?? "—"}</p>
                      </div>
                      <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Vinculado</p>
                        <p className="mt-1 text-sm font-semibold text-ink">
                          {session?.linkedAt ? formatDateTime(session.linkedAt) : "—"}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {error && !connected ? (
                    <p className="mt-4 rounded-2xl bg-stone-50 px-4 py-3 text-xs leading-relaxed text-ink/45">
                      Si el error persiste, verifica en el hosting del bridge que <code className="rounded bg-white px-1">WA_BRIDGE_URL</code> y{" "}
                      <code className="rounded bg-white px-1">WA_BRIDGE_TOKEN</code> coincidan con los definidos en Vercel, y que la sesión de Supabase esté activa.
                    </p>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      leftIcon={connected ? <Smartphone className="h-4 w-4" aria-hidden /> : <QrCode className="h-4 w-4" aria-hidden />}
                      onClick={openLink}
                    >
                      {connected ? "Gestionar dispositivo" : "Vincular dispositivo"}
                    </Button>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-ink/35">
                      <span
                        className={streamConnected ? "h-1.5 w-1.5 rounded-full bg-emerald-500" : "h-1.5 w-1.5 rounded-full bg-amber-500"}
                      />
                      {streamConnected ? "Tiempo real activo" : "Actualización por sondeo (respaldo)"}
                    </span>
                  </div>
                </>
              )}
                </div>
              </Card>
            ) : (
              <Card>
                <CardHeader
                  title="Baileys no está habilitado"
                  description="Este build no incluye el proveedor por QR. Activa NEXT_PUBLIC_WHATSAPP_ENABLED=true para mostrarlo."
                />
              </Card>
            )
          ) : (
            <MetaSettingsPanel
              config={config}
              loading={configLoading}
              error={configError}
              onConfigUpdated={setConfig}
            />
          )}

          <Card>
            <CardHeader
              title="Cola de envíos"
              description="Los mensajes se guardan en IndexedDB y se reintentan cuando hay red y el proveedor activo está disponible. Las imágenes se generan en el dispositivo antes de encolarse, por lo que funcionan sin conexión."
              action={<Badge tone={counts?.failed ? "danger" : counts?.queued ? "warning" : "success"}>{counts ? `${counts.queued} en cola` : "—"}</Badge>}
            />
            <div className="p-5 pt-3 sm:p-6 sm:pt-3">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-amber-50 px-3.5 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-amber-800/55">En cola</p>
                  <p className="mt-1 font-display text-2xl font-semibold text-amber-900">{counts?.queued ?? "—"}</p>
                </div>
                <div className="rounded-2xl bg-red-50 px-3.5 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-red-700/55">Fallidos</p>
                  <p className="mt-1 font-display text-2xl font-semibold text-red-800">{counts?.failed ?? "—"}</p>
                </div>
                <div className="rounded-2xl bg-emerald-50 px-3.5 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-700/55">Enviados</p>
                  <p className="mt-1 font-display text-2xl font-semibold text-emerald-800">{counts?.sent ?? "—"}</p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  loading={processing}
                  leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
                  onClick={() => void handleProcess()}
                >
                  Procesar cola
                </Button>
                <Button
                  variant="secondary"
                  leftIcon={<CheckCircle2 className="h-4 w-4" aria-hidden />}
                  onClick={() => void refreshWhatsAppDeliveryStatuses().then((updated) => {
                    if (updated > 0) toast.success(`Se actualizaron ${updated} estado(s) de entrega.`);
                    else toast.info("No hay estados de entrega nuevos.");
                  })}
                >
                  Consultar entregas
                </Button>
              </div>

              {!queue ? (
                <div className="mt-4 h-24 animate-pulse rounded-2xl bg-stone-50" />
              ) : queue.length === 0 ? (
                <EmptyState
                  className="mt-4 border-0 bg-stone-50/70 py-8"
                  icon={<MessageCircle className="h-6 w-6" aria-hidden />}
                  title="No hay envíos en cola"
                  description="Cuando envíes un ticket, pedido, resumen de recepción o recordatorio, aparecerá aquí."
                />
              ) : (
                <div className="mt-3 divide-y divide-ink/[0.05]">
                  {queue.map((job) => (
                    <div key={job.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={WHATSAPP_QUEUE_TONES[job.status]} dot>
                            {WHATSAPP_QUEUE_LABELS[job.status]}
                          </Badge>
                          <span className="text-xs font-semibold text-ink/65">
                            {WHATSAPP_RECIPIENT_LABELS[job.recipientType]} · {job.recipientName ?? job.to}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-ink/45">
                          {job.to} · {WHATSAPP_KIND_LABELS[job.kind]} · {WHATSAPP_PURPOSE_LABELS[job.purpose ?? "otro"]} · {formatDateTime(job.createdAt)} · intento {job.attempts}/{job.maxAttempts}
                        </p>
                        {job.lastError ? (
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-red-600/75">{job.lastError}</p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {job.status === "queued" || job.status === "failed" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={retryingId === job.id}
                            onClick={() => void handleRetry(job)}
                          >
                            Reintentar
                          </Button>
                        ) : null}
                        <Button
                          variant="ghost"
                          size="sm"
                          leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden />}
                          onClick={() => setRemoveId(job.id)}
                        >
                          Quitar
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Contactos y autorizaciones"
              description="Los proveedores se registran como contactos de confianza. Los clientes necesitan opt-in explícito antes de encolar un mensaje."
              action={<Badge tone="forest" dot>{contacts?.length ?? 0} contacto(s)</Badge>}
            />
            <div className="grid gap-2 p-5 pt-3 sm:grid-cols-3 sm:p-6 sm:pt-3">
              <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Clientes con opt-in</p>
                <p className="mt-1 font-display text-2xl font-semibold text-ink">{contactSummary?.optInCustomers ?? "—"}</p>
                <p className="mt-1 text-[11px] text-ink/35">de {contactSummary?.customers ?? 0} registrados</p>
              </div>
              <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Proveedores</p>
                <p className="mt-1 font-display text-2xl font-semibold text-ink">{contactSummary?.suppliers ?? "—"}</p>
                <p className="mt-1 text-[11px] text-ink/35">registrados para envíos comerciales</p>
              </div>
              <div className="rounded-2xl bg-forest-50/70 px-3.5 py-3">
                <p className="flex items-center gap-1.5 text-xs font-bold text-forest-800">
                  <ShieldCheck className="h-4 w-4" aria-hidden />
                  Cumplimiento básico
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-forest-950/55">
                  El botón de envío exige el opt-in para clientes. El contacto se guarda en IndexedDB y se sincroniza con Supabase cuando hay sesión.
                </p>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Últimos envíos"
              description="Registro local de los envíos procesados. Baileys se sincroniza con whatsapp_logs; Meta se actualiza desde el servidor y su webhook."
              action={<History className="h-4 w-4 text-ink/30" aria-hidden />}
            />
            <div className="p-5 pt-2 sm:p-6 sm:pt-2">
              {!logs ? (
                <div className="h-28 animate-pulse rounded-2xl bg-stone-50" />
              ) : logs.length === 0 ? (
                <EmptyState
                  className="border-0 bg-stone-50/70 py-8"
                  icon={<History className="h-6 w-6" aria-hidden />}
                  title="Todavía no hay envíos"
                />
              ) : (
                <div className="divide-y divide-ink/[0.05]">
                  {logs.map((log) => (
                    <div key={log.id} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">
                            {log.recipientName ?? log.recipientPhone}
                          </p>
                          <p className="mt-0.5 text-xs text-ink/40">
                            {log.recipientPhone} · {WHATSAPP_KIND_LABELS[log.messageKind]} · {formatDateTime(log.sentAt ?? log.createdAt)}
                          </p>
                          <p className="mt-1 text-[11px] text-ink/30">
                            {log.provider ? WHATSAPP_PROVIDER_LABELS[log.provider] : "Proveedor pendiente"}
                            {log.templateName ? ` · plantilla ${log.templateName}` : ""}
                            {log.deliveryStatus ? ` · ${log.deliveryStatus}` : ""}
                          </p>
                        </div>
                        <Badge tone={WHATSAPP_LOG_TONES[log.status]}>{WHATSAPP_LOG_LABELS[log.status]}</Badge>
                      </div>
                      {log.errorMessage ? (
                        <p className="mt-1.5 text-xs leading-relaxed text-red-600/70">{log.errorMessage}</p>
                      ) : null}
                      {log.relatedEntityType ? (
                        <p className="mt-1 text-[11px] text-ink/30">
                          Origen: {log.relatedEntityType} {log.relatedEntityId ?? ""}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Riesgos y buenas prácticas"
              description="Baileys no es oficial y Meta Cloud API sí lo es, pero tiene reglas, aprobación de plantillas y costos. Léelo antes de conectar la cuenta principal."
              action={<ShieldAlert className="h-5 w-5 text-amber-600" aria-hidden />}
            />
            <div className="space-y-3 p-5 pt-3 text-xs leading-relaxed text-ink/50 sm:p-6 sm:pt-3">
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                Baileys es una implementación no oficial de WhatsApp Web. WhatsApp puede restringir o bloquear una cuenta que
                use automatización no autorizada.
              </p>
              <p className="flex items-start gap-2">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Usa una cuenta dedicada al negocio, no la cuenta personal principal. Ten el teléfono disponible para
                reconectar o revocar el dispositivo.
              </p>
              <p className="flex items-start gap-2">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Envía solo a clientes con opt-in y a proveedores registrados. Respeta el límite de 20 mensajes por minuto y
                evita mensajes masivos, promociones no solicitadas o contenido idéntico a muchas personas.
              </p>
              <p className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Las credenciales de Baileys viven en el volumen persistente del bridge. Nunca se exponen al navegador. Si se
                pierde el volumen, habrá que escanear un QR nuevo.
              </p>
              <p className="flex items-start gap-2">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
                Meta Cloud API usa credenciales cifradas en Supabase. Requiere webhook firmado, plantillas aprobadas para
                mensajes proactivos, ventana de atención de 24 h y puede exigir verificación del negocio. Los costos los
                factura Meta directamente.
              </p>
              <div className="rounded-2xl bg-forest-50/70 px-4 py-3 text-forest-950/65">
                Puedes cambiar entre Baileys y Meta desde el selector superior. El proveedor activo se aplica a los mensajes
                nuevos y a los que sigan en cola. La cola se conserva al cambiar de modo.
              </div>
            </div>
          </Card>
        </div>
      </div>

      <WhatsAppLinkModal
        open={linkOpen}
        onClose={closeLink}
        session={session}
        error={error}
        busy={pairing}
        onRequestQr={requestQr}
        onLogout={handleLogout}
      />

      <ConfirmDialog
        open={Boolean(removeId)}
        onClose={() => setRemoveId(null)}
        onConfirm={handleRemove}
        title="¿Quitar el envío de la cola?"
        description="Se elimina el registro local de la cola. El historial de envíos y los registros ya enviados se conservan."
        confirmLabel="Sí, quitar"
        tone="danger"
        loading={removing}
      />

      <ConfirmDialog
        open={Boolean(modeToActivate)}
        onClose={() => {
          if (!switchingMode) setModeToActivate(null);
        }}
        onConfirm={handleModeConfirm}
        title={modeToActivate === "meta" ? "¿Activar Meta Cloud API?" : "¿Activar Baileys por QR?"}
        description={
          modeToActivate === "meta"
            ? "Los mensajes nuevos y los que sigan en cola se enviarán por la API oficial de Meta. La sesión de Baileys se conserva para poder volver."
            : "Los mensajes nuevos y los que sigan en cola se enviarán por el dispositivo vinculado de Baileys. La configuración de Meta se conserva para poder volver."
        }
        confirmLabel="Sí, activar"
        loading={switchingMode}
      />
    </div>
  );
}

export default function WhatsAppSettingsPage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  if (!can(user.role, "settings.manage")) {
    return (
      <PermissionDenied
        title="Solo el dueño puede configurar WhatsApp"
        description="La vinculación del dispositivo, la configuración de Meta, la cola de envíos y las credenciales están reservadas para administradores."
      />
    );
  }
  return <WhatsAppWorkspace />;
}
