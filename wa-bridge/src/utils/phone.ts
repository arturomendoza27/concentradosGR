const E164_DIGITS = /^\d{8,15}$/;

/**
 * Convert a phone number to the international digits expected by WhatsApp JIDs.
 * The PWA sends E.164 strings (`+573001234567`); the bridge also accepts
 * separators, a leading `00` and already-normalized digits.
 */
export function normalizePhoneE164(raw: string): string {
  let value = raw.trim();
  if (!value) throw new Error("El número de WhatsApp es obligatorio.");
  value = value.replace(/[\s\-().]/g, "");
  if (value.startsWith("+")) value = value.slice(1);
  else if (value.startsWith("00")) value = value.slice(2);
  if (!E164_DIGITS.test(value)) {
    throw new Error("Usa el número completo con indicativo de país, por ejemplo +57 300 123 4567.");
  }
  if (value.startsWith("0")) {
    throw new Error("El número internacional no puede iniciar en 0. Usa el indicativo del país.");
  }
  return value;
}

export function toWhatsAppJid(raw: string): string {
  return `${normalizePhoneE164(raw)}@s.whatsapp.net`;
}
