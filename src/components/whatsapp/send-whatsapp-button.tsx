"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { FileText, ImageIcon, MessageCircle, Paperclip, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db/db";
import { getWhatsAppRouteInfo, isWhatsAppEnabled } from "@/lib/whatsapp/api";
import { tryNormalizePhoneE164 } from "@/lib/whatsapp/phone";
import {
  enqueueDocumentMessage,
  enqueueImageMessage,
  enqueueTextMessage,
} from "@/lib/whatsapp/whatsappService";
import type {
  WhatsAppMessageKind,
  WhatsAppPurpose,
  WhatsAppRecipientType,
  WhatsAppRouteInfo,
} from "@/lib/whatsapp/types";
import {
  WHATSAPP_PROVIDER_LABELS,
  WHATSAPP_PURPOSE_LABELS,
  WHATSAPP_RECIPIENT_LABELS,
} from "@/lib/whatsapp/labels";
import { Badge } from "@/components/ui/badge";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export interface SendWhatsAppButtonProps {
  recipientType: WhatsAppRecipientType;
  phone?: string | null;
  recipientName?: string | null;
  message?: string | null;
  imageDataUrl?: string | null;
  documentBase64?: string | null;
  documentFileName?: string | null;
  relatedEntity?: { type: string; id: string } | null;
  /** Business flow used by Meta Cloud API to select an approved template. */
  purpose?: WhatsAppPurpose;
  /** Ordered body variables for the approved Meta template. */
  templateParams?: string[];
  label?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  disabled?: boolean;
  defaultOptIn?: boolean;
  onQueued?: () => void;
}

/**
 * Reusable entry point for sending a ticket, order image, receipt summary or
 * payment reminder through the linked WhatsApp device. The message is stored in
 * IndexedDB first, so the flow works offline and survives a closed tab.
 */
export function SendWhatsAppButton(props: SendWhatsAppButtonProps) {
  if (!isWhatsAppEnabled()) return null;
  return <SendWhatsAppButtonInner {...props} />;
}

function SendWhatsAppButtonInner({
  recipientType,
  phone: initialPhone,
  recipientName: initialName,
  message,
  imageDataUrl,
  documentBase64,
  documentFileName,
  relatedEntity,
  purpose = "otro",
  templateParams,
  label = "Enviar por WhatsApp",
  variant = "primary",
  size = "md",
  className,
  disabled,
  defaultOptIn = false,
  onQueued,
}: SendWhatsAppButtonProps) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [name, setName] = useState(initialName ?? "");
  const [optIn, setOptIn] = useState(recipientType === "supplier" || defaultOptIn);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [routeInfo, setRouteInfo] = useState<WhatsAppRouteInfo | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const normalizedPhone = useMemo(() => tryNormalizePhoneE164(phone), [phone]);
  const initialDisplayPhone = initialPhone ? tryNormalizePhoneE164(initialPhone) ?? initialPhone : "";
  const previewText = (message ?? "").trim();
  const hasImage = Boolean(imageDataUrl);
  const hasDocument = Boolean(documentBase64 && documentFileName);
  const messageKind: WhatsAppMessageKind = hasImage ? "image" : hasDocument ? "document" : "text";

  const contactResult = useLiveQuery(
    async () => {
      if (!open || recipientType !== "customer" || !normalizedPhone) return null;
      const contact = await db.contacts
        .where("[phoneE164+type]")
        .equals([normalizedPhone, "customer"])
        .first();
      return { phone: normalizedPhone, contact: contact ?? null };
    },
    [open, recipientType, normalizedPhone],
  );
  const currentContact =
    contactResult && contactResult.phone === normalizedPhone ? contactResult.contact : undefined;

  useEffect(() => {
    if (!open) return;
    setPhone(initialDisplayPhone);
    setName(initialName ?? "");
    setError(null);
    setOptIn(recipientType === "supplier" || defaultOptIn);
  }, [open, initialDisplayPhone, initialName, recipientType, defaultOptIn]);

  useEffect(() => {
    if (!open) return;
    if (recipientType === "supplier") {
      setOptIn(true);
      return;
    }
    // While the local contact lookup is loading, default to no consent. This
    // avoids carrying an old customer's opt-in to a newly typed number.
    setOptIn(currentContact?.whatsappOptIn === true);
  }, [open, recipientType, normalizedPhone, currentContact?.id, currentContact?.whatsappOptIn]);

  useEffect(() => {
    if (!open || !normalizedPhone) {
      setRouteInfo(null);
      setRouteError(null);
      setRouteLoading(false);
      return;
    }
    let cancelled = false;
    setRouteInfo(null);
    setRouteError(null);
    setRouteLoading(true);
    void getWhatsAppRouteInfo({ to: normalizedPhone, purpose, kind: messageKind })
      .then((info) => {
        if (!cancelled) setRouteInfo(info);
      })
      .catch((caught) => {
        if (!cancelled) {
          setRouteError(
            caught instanceof Error
              ? caught.message
              : "No se pudo consultar el proveedor activo.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRouteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, normalizedPhone, purpose, messageKind]);

  const openModal = () => {
    setPhone(initialDisplayPhone);
    setName(initialName ?? "");
    setError(null);
    setOpen(true);
  };

  const handleSend = async () => {
    if (sending) return;
    setError(null);
    if (!normalizedPhone) {
      setError("Escribe un número completo con indicativo de país. Ejemplo: +57 300 123 4567.");
      return;
    }
    if (recipientType === "customer" && !optIn) {
      setError("Marca la autorización del cliente antes de enviar. Sin opt-in no se encola el mensaje.");
      return;
    }
    if (routeInfo && !routeInfo.allowed) {
      setError(routeInfo.reason ?? "El proveedor activo no permite este envío en este momento.");
      return;
    }
    if (!hasImage && !hasDocument && !previewText) {
      setError("No hay contenido para enviar.");
      return;
    }

    setSending(true);
    try {
      const recipientName = name.trim() || null;
      if (hasImage) {
        await enqueueImageMessage({
          to: normalizedPhone,
          recipientType,
          recipientName,
          optIn,
          imageDataUrl: imageDataUrl as string,
          caption: previewText,
          relatedEntity,
          purpose,
          templateParams,
        });
      } else if (hasDocument) {
        await enqueueDocumentMessage({
          to: normalizedPhone,
          recipientType,
          recipientName,
          optIn,
          documentBase64: documentBase64 as string,
          fileName: documentFileName as string,
          caption: previewText,
          relatedEntity,
          purpose,
          templateParams,
        });
      } else {
        await enqueueTextMessage({
          to: normalizedPhone,
          recipientType,
          recipientName,
          optIn,
          text: previewText,
          relatedEntity,
          purpose,
          templateParams,
        });
      }
      toast.success("Mensaje en cola. Se enviará por el proveedor activo cuando haya conexión.");
      setOpen(false);
      onQueued?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo preparar el envío de WhatsApp.");
    } finally {
      setSending(false);
    }
  };

  let contentPreview: ReactNode;
  if (hasImage) {
    contentPreview = (
      <div className="flex items-start gap-3">
        <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-ink/[0.06] bg-stone-100">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageDataUrl as string} alt="Vista previa del documento" className="h-full w-full object-contain p-1" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-ink/35">Se enviará una imagen</p>
          {previewText ? (
            <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-ink/60">{previewText}</p>
          ) : (
            <p className="mt-1.5 text-sm text-ink/35">Sin mensaje adjunto.</p>
          )}
        </div>
      </div>
    );
  } else if (hasDocument) {
    contentPreview = (
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
          <FileText className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Paperclip className="h-3.5 w-3.5 text-ink/35" aria-hidden />
            <span className="truncate">{documentFileName}</span>
          </p>
          {previewText ? (
            <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink/55">{previewText}</p>
          ) : null}
        </div>
      </div>
    );
  } else {
    contentPreview = (
      <p className="whitespace-pre-line rounded-2xl bg-white px-3.5 py-3 text-sm leading-relaxed text-ink/65 ring-1 ring-ink/[0.06]">
        {previewText}
      </p>
    );
  }

  return (
    <>
      <Button
        variant={variant}
        size={size}
        className={className}
        disabled={disabled}
        leftIcon={<MessageCircle className="h-4 w-4" aria-hidden />}
        onClick={openModal}
      >
        {label}
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Enviar por WhatsApp"
        description="El mensaje se guarda en la cola del dispositivo y se envía por el proveedor activo cuando haya conexión."
        size="md"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={sending}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              loading={sending}
              disabled={Boolean(routeInfo && !routeInfo.allowed)}
              leftIcon={<MessageCircle className="h-4 w-4" aria-hidden />}
              onClick={() => void handleSend()}
            >
              Encolar envío
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge tone={recipientType === "supplier" ? "forest" : "info"}>
            {WHATSAPP_RECIPIENT_LABELS[recipientType]}
          </Badge>
          <Badge tone="neutral">{WHATSAPP_PURPOSE_LABELS[purpose]}</Badge>
          {hasImage ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-ink/45">
              <ImageIcon className="h-3.5 w-3.5" aria-hidden />
              Imagen adjunta
            </span>
          ) : null}
        </div>

        {routeLoading ? (
          <p className="mb-4 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-xs text-ink/50">
            Consultando el proveedor activo y la ventana de servicio de 24 h…
          </p>
        ) : routeInfo ? (
          <div
            className={
              routeInfo.allowed
                ? "mb-4 rounded-2xl border border-forest-700/15 bg-forest-50/60 px-3.5 py-3"
                : "mb-4 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-3"
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={routeInfo.provider === "meta" ? "info" : "neutral"}>
                {WHATSAPP_PROVIDER_LABELS[routeInfo.provider]}
              </Badge>
              <span className="text-xs font-semibold text-ink/65">
                {routeInfo.provider === "baileys"
                  ? "Envío directo por dispositivo vinculado"
                  : routeInfo.channel === "template"
                    ? `Plantilla aprobada: ${routeInfo.templateName ?? "—"}`
                    : "Texto libre (ventana de 24 h abierta)"}
              </span>
            </div>
            {routeInfo.costHint ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink/50">{routeInfo.costHint}</p>
            ) : null}
            {!routeInfo.allowed && routeInfo.reason ? (
              <p className="mt-1.5 text-xs font-semibold leading-relaxed text-red-700">{routeInfo.reason}</p>
            ) : null}
            {routeInfo.channel === "template" && routeInfo.allowed ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink/50">
                Con Meta, el mensaje de abajo se usa para envío libre; fuera de la ventana se envía la
                plantilla configurada para {WHATSAPP_PURPOSE_LABELS[purpose]}.
              </p>
            ) : null}
          </div>
        ) : routeError ? (
          <p className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
            No se pudo consultar el proveedor activo ({routeError}). El mensaje se encolará y se decidirá al
            recuperar conexión.
          </p>
        ) : null}

        <div className="rounded-3xl border border-ink/[0.06] bg-stone-50 p-4">{contentPreview}</div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field
            label="Número de WhatsApp"
            required
            hint="Con indicativo de país. Ej. +57 300 123 4567."
            className="sm:col-span-1"
          >
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="+57 300 123 4567"
            />
          </Field>
          <Field label="Nombre del destinatario" className="sm:col-span-1">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={recipientType === "supplier" ? "Nombre del proveedor" : "Nombre del cliente"}
            />
          </Field>
        </div>

        {recipientType === "customer" ? (
          <div className="mt-4 rounded-2xl border border-ink/[0.06] bg-white p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={optIn}
                onChange={(event) => setOptIn(event.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 rounded border-ink/20 accent-forest-700"
              />
              <span>
                <span className="block text-sm font-semibold text-ink">
                  El cliente autorizó recibir mensajes por WhatsApp
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/45">
                  Se guarda el opt-in en el contacto local. Sin esta autorización no se puede encolar el mensaje.
                </span>
              </span>
            </label>
            {currentContact?.whatsappOptIn ? (
              <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <ShieldCheck className="h-4 w-4" aria-hidden />
                Opt-in registrado para este número
              </p>
            ) : null}
          </div>
        ) : (
          <p className="mt-4 flex items-start gap-2 rounded-2xl bg-forest-50/70 px-4 py-3 text-xs leading-relaxed text-forest-950/70">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden />
            Proveedor registrado: los envíos comerciales a proveedores no requieren el mismo opt-in que un cliente.
          </p>
        )}

        {error ? (
          <p className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700">
            {error}
          </p>
        ) : null}
      </Modal>
    </>
  );
}
