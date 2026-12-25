"use client";

import { parseInvoiceText } from "./parse";
import type { OcrExtraction } from "./types";

/**
 * Local OCR fallback (Tesseract.js) for images. The browser downloads the Spanish
 * language model on first use and caches it; after that it can operate offline.
 */
export async function extractInvoiceWithLocalOcr(
  file: File,
  onProgress?: (progress: number) => void,
): Promise<OcrExtraction> {
  if (!file.type.startsWith("image/")) {
    throw new Error("El OCR local del navegador solo procesa imágenes. Para PDF configura OPENAI_API_KEY o digita los datos.");
  }
  const Tesseract = await import("tesseract.js");
  const worker = await Tesseract.createWorker("spa", 1, {
    logger: (message) => {
      if (message.status === "recognizing text" && typeof message.progress === "number") {
        onProgress?.(message.progress);
      }
    },
  });
  try {
    const { data } = await worker.recognize(file);
    return parseInvoiceText(data.text ?? "");
  } finally {
    await worker.terminate();
  }
}

export async function extractInvoiceWithServer(file: File): Promise<{
  ok: boolean;
  data?: OcrExtraction;
  error?: string;
  code?: string;
}> {
  const form = new FormData();
  form.append("file", file);
  try {
    const response = await fetch("/api/ocr", { method: "POST", body: form });
    const payload = (await response.json().catch(() => ({}))) as {
      data?: OcrExtraction;
      error?: string;
      code?: string;
    };
    if (!response.ok) return { ok: false, error: payload.error ?? "El OCR remoto no respondió.", code: payload.code };
    return { ok: true, data: payload.data };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Sin conexión con el OCR remoto." };
  }
}
