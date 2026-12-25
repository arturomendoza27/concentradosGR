import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { WhatsAppServerError } from "./errors";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";

function encryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new WhatsAppServerError(
      503,
      "ENCRYPTION_KEY_MISSING",
      "Falta ENCRYPTION_KEY en el servidor. Genera una clave de 32 bytes y configúrala antes de guardar credenciales de Meta.",
    );
  }
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new WhatsAppServerError(
      503,
      "ENCRYPTION_KEY_INVALID",
      "ENCRYPTION_KEY debe ser una clave de 32 bytes en base64 o 64 caracteres hex.",
    );
  }
  return key;
}

export function encryptSecret(plainText: string): string {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptSecret(value: string | null | undefined): string {
  if (!value) {
    throw new WhatsAppServerError(503, "META_SECRET_MISSING", "La credencial cifrada de Meta no está guardada.");
  }
  const [version, ivB64, tagB64, ciphertextB64] = value.split(":");
  if (version !== VERSION || !ivB64 || !tagB64 || !ciphertextB64) {
    throw new WhatsAppServerError(
      503,
      "META_SECRET_CORRUPT",
      "La credencial de Meta guardada no tiene un formato válido. Vuelve a guardar la configuración.",
    );
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new WhatsAppServerError(
      503,
      "META_SECRET_DECRYPT_FAILED",
      "No se pudo descifrar la credencial de Meta. Verifica ENCRYPTION_KEY o vuelve a guardar la configuración.",
    );
  }
}
