"use client";

import { downloadBlob, waPhone } from "@/lib/format";

export type ShareOutcome = "shared" | "downloaded" | "cancelled";

/**
 * Share an image through the Web Share API when the browser supports files.
 * Otherwise download the image and open a wa.me deep link with the text body.
 * WhatsApp cannot attach files from a link; the user attaches the downloaded image.
 */
export async function shareImageToWhatsApp(options: {
  blob: Blob;
  filename: string;
  title: string;
  text: string;
  phone?: string | null;
  defaultCountryCode?: string;
}): Promise<ShareOutcome> {
  const { blob, filename, title, text, phone, defaultCountryCode = "57" } = options;
  const file = new File([blob], filename, { type: "image/png" });
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };

  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title, text });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Fall through to the deep-link flow.
    }
  }

  downloadBlob(blob, filename);
  const normalized = phone ? waPhone(phone, defaultCountryCode) : "";
  const url = `https://wa.me/${normalized}?text=${encodeURIComponent(`${text}\n\n(Adjunta la imagen "${filename}" que acabamos de descargar.)`)}`;
  window.open(url, "_blank", "noopener,noreferrer");
  return "downloaded";
}

/** Build a wa.me link pre-filled with text. */
export function whatsAppLink(text: string, phone?: string | null, defaultCountryCode = "57"): string {
  const normalized = phone ? waPhone(phone, defaultCountryCode) : "";
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}

export function openWhatsApp(text: string, phone?: string | null, defaultCountryCode = "57"): void {
  window.open(whatsAppLink(text, phone, defaultCountryCode), "_blank", "noopener,noreferrer");
}
