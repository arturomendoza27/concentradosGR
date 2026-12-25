"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  saveWhatsAppConfig,
  testMetaWhatsAppConnection,
} from "@/lib/whatsapp/api";
import type { WhatsAppConfigPublic } from "@/lib/whatsapp/types";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { toast } from "@/components/ui/toast";
import { MetaTemplateManager } from "@/components/whatsapp/meta-template-manager";

export interface MetaSettingsPanelProps {
  config: WhatsAppConfigPublic | null;
  loading: boolean;
  error: string | null;
  onConfigUpdated: (config: WhatsAppConfigPublic) => void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "No se pudo completar la operación con Meta.";
}

export function MetaSettingsPanel({
  config,
  loading,
  error,
  onConfigUpdated,
}: MetaSettingsPanelProps) {
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [businessPhone, setBusinessPhone] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!config) return;
    setPhoneNumberId(config.meta.phoneNumberId ?? "");
    setWabaId(config.meta.wabaId ?? "");
    setBusinessPhone(config.meta.businessPhoneE164 ?? "");
  }, [config?.meta.phoneNumberId, config?.meta.wabaId, config?.meta.businessPhoneE164]);

  const meta = config?.meta;
  const configured = meta?.configured === true;
  const active = config?.mode === "meta";
  const disabled =
    !config ||
    !config.metaEnabledByBuild ||
    !config.serviceRoleConfigured ||
    !config.encryptionKeyConfigured;
  const webhookUrl = config?.webhookUrl ?? (origin ? `${origin}/api/whatsapp/webhook` : "");

  const generateVerifyToken = () => {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    setVerifyToken(Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""));
    setFormNotice("Verify token generado. Cópialo en la app de Meta antes de guardar.");
  };

  const handleSave = async () => {
    if (saving) return;
    setFormError(null);
    setFormNotice(null);
    if (!phoneNumberId.trim() || !wabaId.trim() || !businessPhone.trim()) {
      setFormError("Completa phone_number_id, waba_id y el teléfono empresarial.");
      return;
    }
    if (!accessToken.trim() || !appSecret.trim() || !verifyToken.trim()) {
      setFormError(
        "Los secretos no se muestran por seguridad. Escribe access_token, app_secret y verify_token para guardar la configuración.",
      );
      return;
    }
    setSaving(true);
    try {
      const next = await saveWhatsAppConfig({
        meta: {
          phoneNumberId: phoneNumberId.trim(),
          wabaId: wabaId.trim(),
          accessToken: accessToken.trim(),
          appSecret: appSecret.trim(),
          verifyToken: verifyToken.trim(),
          businessPhoneE164: businessPhone.trim(),
        },
      });
      onConfigUpdated(next);
      setAccessToken("");
      setAppSecret("");
      setVerifyToken("");
      setFormNotice("Credenciales guardadas y access_token validado contra la API de Meta.");
      toast.success("Configuración de Meta validada y guardada.");
    } catch (caught) {
      setFormError(errorText(caught));
      toast.error(errorText(caught));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setFormError(null);
    setFormNotice(null);
    setTesting(true);
    try {
      const next = await testMetaWhatsAppConnection();
      onConfigUpdated(next);
      setFormNotice("Conexión con Meta verificada correctamente.");
      toast.success("Conexión con Meta verificada.");
    } catch (caught) {
      setFormError(errorText(caught));
      toast.error(errorText(caught));
    } finally {
      setTesting(false);
    }
  };

  const handleCopyWebhook = async () => {
    if (!webhookUrl) return;
    try {
      await navigator.clipboard.writeText(webhookUrl);
      toast.success("URL del webhook copiada.");
    } catch {
      toast.error("No se pudo copiar la URL. Selecciónala manualmente.");
    }
  };

  if (loading && !config) {
    return (
      <Card>
        <CardHeader title="Conexión oficial Meta (Cloud API)" />
        <div className="flex items-center gap-3 p-5 pt-3 text-sm text-ink/45 sm:p-6 sm:pt-3">
          <Loader2 className="h-5 w-5 animate-spin text-forest-700" aria-hidden />
          Leyendo la configuración de Meta…
        </div>
      </Card>
    );
  }

  if (error && !config) {
    return (
      <Card>
        <CardHeader title="Conexión oficial Meta (Cloud API)" />
        <div className="p-5 pt-3 sm:p-6 sm:pt-3">
          <p className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        </div>
      </Card>
    );
  }

  if (!config) return null;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Conexión oficial Meta (Cloud API)"
          description="La PWA llama a la Graph API desde el servidor. El access_token nunca llega al navegador; los secretos se guardan cifrados en Supabase."
          action={
            <Badge tone={active ? "success" : configured ? "info" : "neutral"} dot>
              {active ? "Proveedor activo" : configured ? "Configurado" : "Sin configurar"}
            </Badge>
          }
        />
        <div className="p-5 pt-3 sm:p-6 sm:pt-3">
          {!config.metaEnabledByBuild ? (
            <p className="mb-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Meta Cloud API no está habilitado en este build. Agrega <code className="rounded bg-white px-1">NEXT_PUBLIC_META_WHATSAPP_ENABLED=true</code> y vuelve a desplegar.
            </p>
          ) : null}
          {!config.serviceRoleConfigured ? (
            <p className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Falta <code className="rounded bg-white px-1">SUPABASE_SERVICE_ROLE_KEY</code> en el servidor. Sin esa clave no se puede leer, guardar ni usar la configuración de Meta.
            </p>
          ) : null}
          {!config.encryptionKeyConfigured ? (
            <p className="mb-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Falta <code className="rounded bg-white px-1">ENCRYPTION_KEY</code>. Genera una clave de 32 bytes en base64 antes de guardar credenciales de Meta.
            </p>
          ) : null}
          {meta?.lastError ? (
            <p className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Último error de Meta: {meta.lastError}
            </p>
          ) : null}
          {configured ? (
            <div className="mb-4 rounded-2xl bg-forest-50/70 px-4 py-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-forest-800">
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                {meta?.verifiedName ?? "Cuenta de Meta configurada"}
              </p>
              <p className="mt-1 text-xs text-forest-950/55">
                {meta?.displayPhone ?? meta?.businessPhoneE164 ?? "Número no informado"}
                {meta?.configuredAt ? ` · validado ${formatDateTime(meta.configuredAt)}` : ""}
              </p>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="phone_number_id"
              required
              hint="ID numérico del número de WhatsApp Business en Meta."
            >
              <Input
                value={phoneNumberId}
                onChange={(event) => setPhoneNumberId(event.target.value)}
                inputMode="numeric"
                placeholder="123456789012345"
                disabled={disabled}
              />
            </Field>
            <Field
              label="whatsapp business account id"
              required
              hint="waba_id de la cuenta de negocio."
            >
              <Input
                value={wabaId}
                onChange={(event) => setWabaId(event.target.value)}
                inputMode="numeric"
                placeholder="123456789012345"
                disabled={disabled}
              />
            </Field>
            <Field label="Teléfono empresarial" required hint="Formato E.164, con indicativo de país.">
              <Input
                value={businessPhone}
                onChange={(event) => setBusinessPhone(event.target.value)}
                inputMode="tel"
                placeholder="+573001234567"
                disabled={disabled}
              />
            </Field>
            <Field
              label="Access token"
              required
              hint={
                meta?.hasAccessToken
                  ? "Hay un token guardado. No se muestra; vuelve a escribirlo para cambiarlo."
                  : "Token de un System User con permisos de WhatsApp."
              }
            >
              <Input
                type="password"
                value={accessToken}
                onChange={(event) => setAccessToken(event.target.value)}
                autoComplete="off"
                placeholder={meta?.hasAccessToken ? "•••••••• (guardado)" : "EAAG..."}
                disabled={disabled}
              />
            </Field>
            <Field
              label="App secret"
              required
              hint={
                meta?.hasAppSecret
                  ? "Hay un secreto guardado. No se muestra; vuelve a escribirlo para cambiarlo."
                  : "App Secret de la app de Meta; se usa para validar la firma del webhook."
              }
            >
              <Input
                type="password"
                value={appSecret}
                onChange={(event) => setAppSecret(event.target.value)}
                autoComplete="off"
                placeholder={meta?.hasAppSecret ? "•••••••• (guardado)" : "App Secret"}
                disabled={disabled}
              />
            </Field>
            <Field
              label="Verify token"
              required
              hint="Al menos 32 caracteres. Debe coincidir con el configurado en Meta."
            >
              <div className="flex gap-2">
                <Input
                  value={verifyToken}
                  onChange={(event) => setVerifyToken(event.target.value)}
                  autoComplete="off"
                  placeholder={meta?.hasVerifyToken ? "•••••••• (guardado)" : "32+ caracteres"}
                  disabled={disabled}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  leftIcon={<KeyRound className="h-4 w-4" aria-hidden />}
                  onClick={generateVerifyToken}
                  disabled={disabled}
                >
                  Generar
                </Button>
              </div>
            </Field>
          </div>

          {formError ? (
            <p className="mt-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {formError}
            </p>
          ) : null}
          {formNotice ? (
            <p className="mt-4 rounded-2xl border border-forest-700/15 bg-forest-50/70 px-4 py-3 text-xs leading-relaxed text-forest-900">
              {formNotice}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              loading={saving}
              leftIcon={<Cloud className="h-4 w-4" aria-hidden />}
              onClick={() => void handleSave()}
              disabled={disabled}
            >
              Guardar y probar
            </Button>
            <Button
              variant="secondary"
              loading={testing}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
              onClick={() => void handleTest()}
              disabled={disabled || !configured}
            >
              Probar conexión guardada
            </Button>
            {active ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                Meta es el proveedor activo.
              </span>
            ) : null}
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Webhook de Meta"
          description="Pega esta URL en el panel de la app de Meta, verifica el token y suscribe el campo messages."
          action={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Copy className="h-3.5 w-3.5" aria-hidden />}
              onClick={() => void handleCopyWebhook()}
              disabled={!webhookUrl}
            >
              Copiar URL
            </Button>
          }
        />
        <div className="space-y-3 p-5 pt-3 sm:p-6 sm:pt-3">
          <code className="block break-all rounded-2xl bg-ink px-4 py-3 text-xs leading-relaxed text-white/85">
            {webhookUrl || "Configura NEXT_PUBLIC_APP_URL para mostrar la URL exacta."}
          </code>
          <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-ink/55">
            <li>En Meta for Developers abre tu app y el producto WhatsApp.</li>
            <li>En Configuration → Webhook, pega la URL y el mismo verify token.</li>
            <li>Verifica y suscribe el campo <code className="rounded bg-stone-100 px-1">messages</code>.</li>
            <li>Los estados enviados/entregados/leídos y los mensajes entrantes actualizan la ventana de 24 h.</li>
          </ol>
          <p className="text-[11px] leading-relaxed text-ink/35">
            Graph API configurada: {config.graphVersion}. El webhook valida la firma HMAC antes de procesar cada evento.
          </p>
        </div>
      </Card>

      <MetaTemplateManager enabled={config.metaEnabledByBuild} />

      <Card>
        <CardHeader
          title="Costos, plantillas y cumplimiento"
          description="Meta gestiona la facturación; esta app no cobra ni calcula el importe final."
          action={<AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden />}
        />
        <div className="space-y-3 p-5 pt-3 text-xs leading-relaxed text-ink/55 sm:p-6 sm:pt-3">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
            Meta cobra por mensaje o conversación según la categoría (Utility, Marketing, Authentication) y el país. Las
            tarifas cambian; consúltalas en el panel de Meta antes de operar.
          </p>
          <p className="flex items-start gap-2">
            <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
            Fuera de la ventana de 24 h desde el último mensaje del contacto, los tickets, pedidos, CMR y recordatorios
            deben usar plantillas aprobadas. Si no hay una plantilla aprobada para el caso, la app bloquea el envío
            proactivo.
          </p>
          <p className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
            El número debe estar registrado y la verificación del negocio puede ser necesaria para límites, plantillas y
            calidad. El opt-in del cliente se sigue exigiendo antes de encolar.
          </p>
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
            La aprobación de plantillas puede tardar y una plantilla rechazada debe corregirse y solicitarse de nuevo.
            Usa el número de prueba de Meta solo con destinatarios autorizados.
          </p>
          <div className="rounded-2xl bg-forest-50/70 px-4 py-3 text-forest-950/65">
            El contador de mensajes exitosos por tipo y mes está en el dashboard. Se registra el message_id de Meta para
            trazabilidad, pero no se implementa facturación.
          </div>
        </div>
      </Card>
    </div>
  );
}
