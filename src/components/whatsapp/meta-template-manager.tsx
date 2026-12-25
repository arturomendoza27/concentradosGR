"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Plus, RefreshCw } from "lucide-react";
import {
  assignMetaTemplatePurpose,
  createMetaWhatsAppTemplate,
  getMetaWhatsAppTemplates,
  syncMetaWhatsAppTemplates,
  updateMetaWhatsAppTemplate,
} from "@/lib/whatsapp/api";
import {
  WHATSAPP_PURPOSE_LABELS,
  WHATSAPP_TEMPLATE_STATUS_TONES,
} from "@/lib/whatsapp/labels";
import type { WhatsAppPurpose, WhatsAppTemplate } from "@/lib/whatsapp/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { EmptyState } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";

const PURPOSES: WhatsAppPurpose[] = [
  "ticket_venta",
  "pedido_proveedor",
  "cmr_recepcion",
  "recordatorio_pago",
  "otro",
];

const CATEGORIES = ["UTILITY", "MARKETING", "AUTHENTICATION"] as const;
type TemplateCategory = (typeof CATEGORIES)[number];
type HeaderType = "NONE" | "IMAGE" | "DOCUMENT" | "TEXT";

interface SuggestedTemplate {
  name: string;
  category: TemplateCategory;
  header: HeaderType;
  body: string;
  footer: string;
}

const SUGGESTED: Partial<Record<WhatsAppPurpose, SuggestedTemplate>> = {
  ticket_venta: {
    name: "ticket_venta",
    category: "UTILITY",
    header: "IMAGE",
    body: "Hola {{1}}, te compartimos tu compra {{2}} por {{3}}. ¡Gracias por preferirnos!",
    footer: "ConcentradosGR",
  },
  pedido_proveedor: {
    name: "pedido_proveedor",
    category: "UTILITY",
    header: "IMAGE",
    body: "Hola {{1}}, adjuntamos el pedido {{2}} por {{3}}. Por favor confirma la recepción. Gracias.",
    footer: "ConcentradosGR",
  },
  cmr_recepcion: {
    name: "cmr_recepcion",
    category: "UTILITY",
    header: "NONE",
    body: "Hola {{1}}, confirmamos la recepción {{2}} de la factura {{3}} por {{4}}. Gracias.",
    footer: "ConcentradosGR",
  },
  recordatorio_pago: {
    name: "recordatorio_pago",
    category: "UTILITY",
    header: "NONE",
    body: "Hola {{1}}, te recordamos el saldo pendiente del documento {{2}} por {{3}}. Gracias.",
    footer: "ConcentradosGR",
  },
};

const VARIABLES_HELP: Partial<Record<WhatsAppPurpose, string>> = {
  ticket_venta: "{{1}} cliente, {{2}} número de venta, {{3}} total. Cabecera IMAGE.",
  pedido_proveedor: "{{1}} proveedor, {{2}} número de pedido, {{3}} total. Cabecera IMAGE.",
  cmr_recepcion: "{{1}} proveedor, {{2}} número de recepción, {{3}} factura, {{4}} total. Sin cabecera.",
  recordatorio_pago: "{{1}} nombre, {{2}} documento, {{3}} saldo. Sin cabecera.",
};

const STATUS_LABELS: Record<string, string> = {
  APPROVED: "Aprobada",
  PENDING: "Pendiente",
  REJECTED: "Rechazada",
  PAUSED: "Pausada",
  DISABLED: "Deshabilitada",
  DELETED: "Eliminada",
  DRAFT: "Borrador",
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "No se pudo completar la operación con Meta.";
}

function purposeLabel(purpose: WhatsAppPurpose | null): string {
  return purpose ? WHATSAPP_PURPOSE_LABELS[purpose] : "Sin asociar";
}

export function MetaTemplateManager({ enabled }: { enabled: boolean }) {
  const [templates, setTemplates] = useState<WhatsAppTemplate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [savingPurpose, setSavingPurpose] = useState<string | null>(null);
  const [editing, setEditing] = useState<WhatsAppTemplate | null>(null);
  const [editCategory, setEditCategory] = useState<TemplateCategory>("UTILITY");
  const [editComponents, setEditComponents] = useState("");
  const [updating, setUpdating] = useState(false);

  const [purpose, setPurpose] = useState<WhatsAppPurpose>("ticket_venta");
  const [name, setName] = useState("ticket_venta");
  const [language, setLanguage] = useState("es_CO");
  const [category, setCategory] = useState<TemplateCategory>("UTILITY");
  const [headerType, setHeaderType] = useState<HeaderType>("IMAGE");
  const [headerText, setHeaderText] = useState("");
  const [body, setBody] = useState(SUGGESTED.ticket_venta?.body ?? "");
  const [footer, setFooter] = useState(SUGGESTED.ticket_venta?.footer ?? "");
  const [buttonsText, setButtonsText] = useState("");

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const rows = await getMetaWhatsAppTemplates();
      setTemplates(rows);
      setError(null);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!enabled) return;
    void loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setError(null);
    try {
      const result = await syncMetaWhatsAppTemplates();
      setTemplates(result.templates);
      toast.success(`Plantillas sincronizadas: ${result.templates.length}.`);
    } catch (caught) {
      setError(errorText(caught));
      toast.error(errorText(caught));
    } finally {
      setSyncing(false);
    }
  };

  const choosePurpose = (next: WhatsAppPurpose) => {
    setPurpose(next);
    const suggestion = SUGGESTED[next];
    if (suggestion) {
      setName(suggestion.name);
      setCategory(suggestion.category);
      setHeaderType(suggestion.header);
      setBody(suggestion.body);
      setFooter(suggestion.footer);
      setHeaderText("");
      setButtonsText("");
    }
  };

  const buildComponents = (): unknown[] | null => {
    if (!body.trim()) {
      toast.error("El cuerpo de la plantilla es obligatorio.");
      return null;
    }
    const components: unknown[] = [];
    if (headerType === "TEXT") {
      if (!headerText.trim()) {
        toast.error("Escribe el texto de la cabecera o elige otra cabecera.");
        return null;
      }
      components.push({ type: "HEADER", format: "TEXT", text: headerText.trim() });
    } else if (headerType === "IMAGE" || headerType === "DOCUMENT") {
      components.push({ type: "HEADER", format: headerType });
    }
    components.push({ type: "BODY", text: body.trim() });
    if (footer.trim()) components.push({ type: "FOOTER", text: footer.trim() });
    if (buttonsText.trim()) {
      try {
        const parsed = JSON.parse(buttonsText) as unknown;
        if (!Array.isArray(parsed)) {
          toast.error("Los botones deben ser un arreglo JSON.");
          return null;
        }
        if (parsed.length > 0) components.push({ type: "BUTTONS", buttons: parsed });
      } catch {
        toast.error("El JSON de botones no es válido.");
        return null;
      }
    }
    return components;
  };

  const handleCreate = async () => {
    if (creating) return;
    if (!name.trim() || !language.trim()) {
      toast.error("Completa nombre e idioma de la plantilla.");
      return;
    }
    const components = buildComponents();
    if (!components) return;
    setCreating(true);
    setError(null);
    try {
      const result = await createMetaWhatsAppTemplate({
        name: name.trim(),
        language: language.trim(),
        category,
        purpose,
        components,
      });
      setTemplates(result.templates);
      toast.success("Solicitud de plantilla enviada a Meta. Queda pendiente de aprobación.");
      setShowForm(false);
    } catch (caught) {
      setError(errorText(caught));
      toast.error(errorText(caught));
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (template: WhatsAppTemplate) => {
    setEditing(template);
    setEditCategory(template.category);
    setEditComponents(JSON.stringify(template.components, null, 2));
    setShowForm(false);
    setError(null);
  };

  const handleUpdate = async () => {
    if (!editing || updating) return;
    let components: unknown;
    try {
      components = JSON.parse(editComponents);
    } catch {
      toast.error("El JSON de componentes no es válido.");
      return;
    }
    if (!Array.isArray(components) || components.length === 0) {
      toast.error("Los componentes deben ser un arreglo JSON no vacío.");
      return;
    }
    const hasBody = components.some((component) => {
      if (!component || typeof component !== "object") return false;
      const item = component as { type?: unknown; text?: unknown };
      return String(item.type ?? "").toUpperCase() === "BODY" && typeof item.text === "string" && item.text.trim().length > 0;
    });
    if (!hasBody) {
      toast.error("La plantilla debe incluir un componente BODY con texto.");
      return;
    }
    setUpdating(true);
    setError(null);
    try {
      const result = await updateMetaWhatsAppTemplate(editing.id, {
        category: editCategory,
        components,
      });
      setTemplates((current) =>
        current ? current.map((item) => (item.id === editing.id ? result.template : item)) : current,
      );
      setEditing(null);
      toast.success("Plantilla reenviada a Meta. Queda pendiente de aprobación.");
    } catch (caught) {
      setError(errorText(caught));
      toast.error(errorText(caught));
    } finally {
      setUpdating(false);
    }
  };

  const handleAssignPurpose = async (template: WhatsAppTemplate, next: WhatsAppPurpose | null) => {
    if (savingPurpose) return;
    setSavingPurpose(template.id);
    try {
      const result = await assignMetaTemplatePurpose(template.id, next);
      setTemplates((current) =>
        current ? current.map((item) => (item.id === template.id ? result.template : item)) : current,
      );
      toast.success("Caso de uso actualizado.");
    } catch (caught) {
      toast.error(errorText(caught));
    } finally {
      setSavingPurpose(null);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Plantillas de Meta"
        description="Los mensajes proactivos fuera de la ventana de 24 h deben usar una plantilla aprobada. Sincroniza el estado o solicita una nueva."
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" loading={syncing} leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden />} onClick={() => void handleSync()}>
              Sincronizar
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden />}
              onClick={() => {
                setShowForm((current) => !current);
                setEditing(null);
              }}
            >
              {showForm ? "Cerrar" : "Nueva"}
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-5 pt-3 sm:p-6 sm:pt-3">
        {error ? (
          <p className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}

        {editing ? (
          <div className="rounded-3xl border border-amber-200 bg-amber-50/60 p-4">
            <p className="text-sm font-bold text-ink">Editar y reenviar: {editing.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink/45">
              Corrige los componentes. Meta reevaluará la plantilla y el estado pasará a pendiente.
            </p>
            <div className="mt-4 grid gap-3">
              <Field label="Categoría">
                <Select value={editCategory} onChange={(event) => setEditCategory(event.target.value as TemplateCategory)}>
                  {CATEGORIES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Componentes (JSON)" hint="Debe conservar un componente BODY con texto.">
                <Textarea
                  className="min-h-[180px] font-mono text-xs"
                  value={editComponents}
                  onChange={(event) => setEditComponents(event.target.value)}
                />
              </Field>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={updating}>
                Cancelar
              </Button>
              <Button variant="primary" loading={updating} onClick={() => void handleUpdate()}>
                Reenviar a Meta
              </Button>
            </div>
          </div>
        ) : null}

        {showForm ? (
          <div className="rounded-3xl border border-ink/[0.07] bg-stone-50/70 p-4">
            <p className="text-sm font-bold text-ink">Solicitar una plantilla</p>
            <p className="mt-1 text-xs leading-relaxed text-ink/45">
              Meta revisa el contenido antes de aprobarlo. Usa una plantilla aprobada por caso de uso; si hay varias,
              la app usará la actualizada más recientemente con ese caso.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="Caso de uso" required>
                <Select value={purpose} onChange={(event) => choosePurpose(event.target.value as WhatsAppPurpose)}>
                  {PURPOSES.map((item) => (
                    <option key={item} value={item}>
                      {WHATSAPP_PURPOSE_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Categoría" required>
                <Select value={category} onChange={(event) => setCategory(event.target.value as TemplateCategory)}>
                  {CATEGORIES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Nombre en Meta" required hint="Minúsculas, números y guiones bajos.">
                <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="ticket_venta" />
              </Field>
              <Field label="Idioma" required hint="Ejemplo: es_CO o es.">
                <Input value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="es_CO" />
              </Field>
              <Field label="Cabecera">
                <Select value={headerType} onChange={(event) => setHeaderType(event.target.value as HeaderType)}>
                  <option value="NONE">Sin cabecera</option>
                  <option value="IMAGE">Imagen</option>
                  <option value="DOCUMENT">Documento</option>
                  <option value="TEXT">Texto</option>
                </Select>
              </Field>
              {headerType === "TEXT" ? (
                <Field label="Texto de cabecera">
                  <Input value={headerText} onChange={(event) => setHeaderText(event.target.value)} />
                </Field>
              ) : null}
              <Field label="Cuerpo" required className="sm:col-span-2" hint="Usa {{1}}, {{2}}, … para las variables que enviará la app.">
                <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={3} />
              </Field>
              <Field label="Pie (opcional)" className="sm:col-span-2">
                <Input value={footer} onChange={(event) => setFooter(event.target.value)} />
              </Field>
              <Field
                label="Botones (opcional, JSON)"
                className="sm:col-span-2"
                hint='Ejemplo: [{"type":"QUICK_REPLY","text":"Confirmar"}]'
              >
                <Textarea
                  className="font-mono text-xs"
                  value={buttonsText}
                  onChange={(event) => setButtonsText(event.target.value)}
                  rows={2}
                />
              </Field>
            </div>
            {VARIABLES_HELP[purpose] ? (
              <p className="mt-3 rounded-2xl bg-white px-3.5 py-2.5 text-[11px] leading-relaxed text-ink/50 ring-1 ring-ink/[0.05]">
                Variables que envía esta app para {WHATSAPP_PURPOSE_LABELS[purpose]}: {VARIABLES_HELP[purpose]}
              </p>
            ) : null}
            <div className="mt-4 flex justify-end">
              <Button variant="primary" loading={creating} onClick={() => void handleCreate()}>
                Solicitar aprobación
              </Button>
            </div>
          </div>
        ) : null}

        {loading && !templates ? (
          <div className="flex items-center gap-3 rounded-2xl bg-stone-50 px-4 py-5 text-sm text-ink/45">
            <Loader2 className="h-5 w-5 animate-spin text-forest-700" aria-hidden />
            Leyendo plantillas…
          </div>
        ) : !templates || templates.length === 0 ? (
          <EmptyState
            className="border-0 bg-stone-50/70 py-8"
            title="No hay plantillas locales"
            description="Pulsa Sincronizar para leer las plantillas de Meta o solicita una nueva."
          />
        ) : (
          <div className="divide-y divide-ink/[0.05]">
            {templates.map((template) => (
              <div key={template.id} className="py-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-bold text-ink">{template.name}</span>
                      <Badge tone={WHATSAPP_TEMPLATE_STATUS_TONES[template.status] ?? "neutral"}>
                        {STATUS_LABELS[template.status] ?? template.status}
                      </Badge>
                      <span className="text-[11px] text-ink/35">
                        {template.language} · {template.category}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink/45">{purposeLabel(template.purpose)}</p>
                    {template.rejectedReason ? (
                      <p className="mt-1 text-xs leading-relaxed text-red-600/80">Motivo: {template.rejectedReason}</p>
                    ) : null}
                    {template.purpose === "ticket_venta" || template.purpose === "pedido_proveedor" ? (
                      <p className="mt-1 text-[11px] text-ink/35">
                        Debe incluir cabecera IMAGE para recibir el ticket o pedido generado en el dispositivo.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex w-full shrink-0 flex-col gap-2 sm:w-52">
                    {template.status === "REJECTED" ? (
                      <Button variant="secondary" size="sm" onClick={() => startEdit(template)}>
                        Editar y reenviar
                      </Button>
                    ) : null}
                    <Select
                      aria-label={`Caso de uso para ${template.name}`}
                      value={template.purpose ?? ""}
                      disabled={savingPurpose === template.id}
                      onChange={(event) =>
                        void handleAssignPurpose(
                          template,
                          event.target.value ? (event.target.value as WhatsAppPurpose) : null,
                        )
                      }
                    >
                      <option value="">Sin asociar</option>
                      {PURPOSES.map((item) => (
                        <option key={item} value={item}>
                          {WHATSAPP_PURPOSE_LABELS[item]}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
