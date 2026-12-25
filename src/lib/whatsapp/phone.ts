import type { WhatsAppRecipientType } from "./types";

const DEFAULT_COUNTRY_CODE = (process.env.NEXT_PUBLIC_DEFAULT_COUNTRY_CODE ?? "57").replace(/\D/g, "") || "57";
const E164_DIGITS = /^\d{8,15}$/;

function finalize(digits: string): string {
  const cleaned = digits.replace(/\D/g, "");
  if (!E164_DIGITS.test(cleaned) || cleaned.startsWith("0")) {
    throw new Error("Usa el número completo con indicativo de país, por ejemplo +57 300 123 4567.");
  }
  return `+${cleaned}`;
}

/**
 * Normalize a human-entered phone to E.164. A local number (up to 10 digits)
 * receives the configured default country code. International numbers should
 * include `+` or `00`; when they already start with the default country code,
 * the bridge and the PWA both accept them.
 */
export function normalizePhoneE164(raw: string, defaultCountryCode = DEFAULT_COUNTRY_CODE): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("El número de WhatsApp es obligatorio.");
  if (/[^\d+\-().\s]/.test(trimmed)) {
    throw new Error("El número solo puede incluir dígitos, espacios, +, guiones y paréntesis.");
  }
  let value = trimmed.replace(/[\s\-().]/g, "");

  if (value.startsWith("+")) return finalize(value.slice(1));
  if (value.startsWith("00")) return finalize(value.slice(2));

  if (value.startsWith("0")) value = value.replace(/^0+/, "");
  if (!value) throw new Error("El número de WhatsApp es obligatorio.");

  const digits = value.replace(/\D/g, "");
  const country = defaultCountryCode.replace(/\D/g, "") || "57";

  if (digits.length <= 10) return finalize(`${country}${digits}`);
  if (digits.startsWith(country)) return finalize(digits);
  return finalize(digits);
}

export function tryNormalizePhoneE164(raw: string): string | null {
  try {
    return normalizePhoneE164(raw);
  } catch {
    return null;
  }
}

export function whatsappDigits(phoneE164: string): string {
  return phoneE164.replace(/\D/g, "");
}

export function contactIdFor(phoneE164: string, type: WhatsAppRecipientType): string {
  return `contact_${type}_${whatsappDigits(phoneE164)}`;
}
