import { NextResponse } from "next/server";
import { parseDateToInput } from "@/lib/ocr/parse";
import type { OcrExtraction, OcrExtractionItem } from "@/lib/ocr/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BYTES = 4 * 1024 * 1024;

const INVOICE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["supplierName", "invoiceNumber", "invoiceDate", "dueDate", "total", "items"],
  properties: {
    supplierName: { type: ["string", "null"] },
    invoiceNumber: { type: ["string", "null"] },
    invoiceDate: { type: ["string", "null"], description: "Fecha de emisión en formato YYYY-MM-DD" },
    dueDate: { type: ["string", "null"], description: "Fecha de vencimiento en formato YYYY-MM-DD" },
    total: { type: ["number", "null"] },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "quantity", "unit", "unitPrice", "lineTotal"],
        properties: {
          description: { type: "string" },
          quantity: { type: ["number", "null"] },
          unit: { type: ["string", "null"] },
          unitPrice: { type: ["number", "null"] },
          lineTotal: { type: ["number", "null"] },
        },
      },
    },
  },
};

const PROMPT = `Eres un asistente contable para una tienda agropecuaria en Latinoamérica.
Extrae los datos de esta factura de proveedor con máxima fidelidad.

Reglas:
- Devuelve los importes como números en la moneda de la factura, sin símbolos ni separadores de miles (ejemplo: 125000.50).
- No conviertas a centavos ni a otra moneda.
- Las fechas deben ir en formato YYYY-MM-DD. Si no aparecen, usa null.
- En "items" incluye cada línea de producto/servicio con su descripción, cantidad, unidad (bulto, kg, lb, unidad u otra), precio unitario y total de línea.
- Si un dato no aparece con claridad, usa null. No inventes valores.
- Ignora subtotales, impuestos, descuentos y totales dentro de "items"; esos van en los campos de cabecera cuando aplique.
- Responde en español.`;

interface OpenAiResponse {
  output_text?: string;
  output?: Array<{
    content?: Array<{ type?: string; text?: string }>;
  }>;
  error?: { message?: string };
}

function toCents(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

function outputText(payload: OpenAiResponse): string | null {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) return payload.output_text;
  const pieces: string[] = [];
  for (const output of payload.output ?? []) {
    for (const content of output.content ?? []) {
      if (content.type === "output_text" && typeof content.text === "string") pieces.push(content.text);
    }
  }
  return pieces.length ? pieces.join("\n") : null;
}

export async function POST(request: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "El OCR remoto no está configurado. La app puede intentar OCR local para imágenes; para PDF define OPENAI_API_KEY en el servidor.",
        code: "OCR_NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "No se recibió el archivo." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Adjunta una imagen o un PDF de la factura." }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "El archivo está vacío." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      {
        error:
          "El archivo supera el límite de 4 MB de esta función. Comprime la imagen, divide el PDF o usa el formulario manual.",
        code: "FILE_TOO_LARGE",
      },
      { status: 413 },
    );
  }
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const isImage = file.type.startsWith("image/");
  if (!isPdf && !isImage) {
    return NextResponse.json({ error: "Solo se aceptan imágenes o PDF." }, { status: 415 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");
  const mime = isPdf ? "application/pdf" : file.type || "image/jpeg";
  const dataUrl = `data:${mime};base64,${base64}`;

  const contentBlock = isPdf
    ? { type: "input_file", filename: file.name, file_data: dataUrl }
    : { type: "input_image", image_url: dataUrl };

  const model = process.env.OPENAI_OCR_MODEL || "gpt-4.1-mini";
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        store: false,
        max_output_tokens: 4000,
        input: [
          {
            role: "user",
            content: [{ type: "input_text", text: PROMPT }, contentBlock],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "supplier_invoice",
            strict: true,
            schema: INVOICE_SCHEMA,
          },
        },
      }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? `No se pudo contactar el OCR: ${error.message}` : "No se pudo contactar el OCR." },
      { status: 502 },
    );
  }

  const payload = (await response.json().catch(() => ({}))) as OpenAiResponse;
  if (!response.ok) {
    return NextResponse.json(
      { error: payload.error?.message ?? "El proveedor de OCR devolvió un error." },
      { status: 502 },
    );
  }
  const raw = outputText(payload);
  if (!raw) {
    return NextResponse.json({ error: "El OCR no devolvió datos legibles. Intenta con una foto más nítida." }, { status: 422 });
  }

  let parsed: {
    supplierName?: string | null;
    invoiceNumber?: string | null;
    invoiceDate?: string | null;
    dueDate?: string | null;
    total?: number | null;
    items?: Array<{
      description?: string;
      quantity?: number | null;
      unit?: string | null;
      unitPrice?: number | null;
      lineTotal?: number | null;
    }>;
  };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "El OCR devolvió un formato inesperado. Revisa la factura manualmente." }, { status: 422 });
  }

  const items: OcrExtractionItem[] = (parsed.items ?? []).slice(0, 60).map((item) => ({
    description: String(item.description ?? "").trim(),
    quantity: typeof item.quantity === "number" && Number.isFinite(item.quantity) ? item.quantity : null,
    unit: item.unit ? String(item.unit).trim() : null,
    unitPriceCents: toCents(item.unitPrice),
    lineTotalCents: toCents(item.lineTotal),
  }));

  const data: OcrExtraction = {
    supplierName: parsed.supplierName ? String(parsed.supplierName).trim().slice(0, 160) : null,
    invoiceNumber: parsed.invoiceNumber ? String(parsed.invoiceNumber).trim().slice(0, 60) : null,
    invoiceDate: parseDateToInput(parsed.invoiceDate ?? null),
    dueDate: parseDateToInput(parsed.dueDate ?? null),
    totalCents: toCents(parsed.total),
    items,
  };

  return NextResponse.json({ data });
}
