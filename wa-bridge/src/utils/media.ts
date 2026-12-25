import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { BridgeError } from "./errors.js";

const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 20_000;

export interface InlineMedia {
  buffer: Buffer;
  mimeType?: string;
}

export interface RemoteMedia {
  buffer: Buffer;
  mimeType: string;
  finalUrl: string;
}

export function decodeBase64Media(input: string, maxBytes: number): InlineMedia {
  const value = input.trim();
  if (!value) throw new BridgeError(400, "INVALID_MEDIA", "El contenido base64 está vacío.");

  const dataUrl = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/is.exec(value);
  const base64 = dataUrl ? (dataUrl[2] ?? "") : value;
  const cleaned = base64.replace(/\s+/g, "");
  if (!cleaned) throw new BridgeError(400, "INVALID_MEDIA", "El contenido base64 no es válido.");

  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0) {
    throw new BridgeError(400, "INVALID_MEDIA", "No se pudo decodificar el contenido base64.");
  }
  if (buffer.length > maxBytes) {
    throw new BridgeError(
      413,
      "MEDIA_TOO_LARGE",
      `El archivo supera el máximo permitido (${Math.round(maxBytes / 1024 / 1024)} MB).`,
    );
  }

  return { buffer, mimeType: dataUrl?.[1]?.toLowerCase() };
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  const [a = -1, b = -1, c = -1] = parts;
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && b !== undefined && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(address: string): boolean {
  const normalized = address.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normalized);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(normalized)) return true;
  if (normalized.startsWith("ff")) return true;
  if (normalized.startsWith("2001:db8:")) return true;
  return false;
}

function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIpv4(address);
  if (family === 6) return isPrivateIpv6(address);
  return true;
}

async function assertAllowedUrl(raw: URL, allowlist: string[]): Promise<void> {
  if (raw.protocol !== "https:") {
    throw new BridgeError(400, "INVALID_MEDIA_URL", "La URL de medios debe usar HTTPS.");
  }
  if (raw.username || raw.password) {
    throw new BridgeError(400, "INVALID_MEDIA_URL", "La URL de medios no puede incluir credenciales.");
  }
  const hostname = raw.hostname.toLowerCase();
  if (allowlist.length > 0 && !allowlist.includes(hostname)) {
    throw new BridgeError(400, "MEDIA_HOST_NOT_ALLOWED", "El host de medios no está autorizado.");
  }
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new BridgeError(400, "INVALID_MEDIA_URL", "La URL de medios apunta a una dirección privada.");
    }
    return;
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new BridgeError(400, "INVALID_MEDIA_URL", "No se pudo resolver el host de medios.");
  }
  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new BridgeError(400, "INVALID_MEDIA_URL", "La URL de medios apunta a una red privada.");
  }
}

/**
 * Download remote media with HTTPS-only validation, private-IP blocking,
 * optional host allowlist, redirect validation, timeout and a hard byte cap.
 * The PWA normally sends base64 so it can queue images offline; this path is
 * for integrations that prefer URLs.
 */
export async function fetchRemoteMedia(
  url: string,
  options: { maxBytes: number; allowedHosts: string[] },
): Promise<RemoteMedia> {
  let current: URL;
  try {
    current = new URL(url);
  } catch {
    throw new BridgeError(400, "INVALID_MEDIA_URL", "La URL de medios no es válida.");
  }

  for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt += 1) {
    await assertAllowedUrl(current, options.allowedHosts);
    let response: Response;
    try {
      response = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { "user-agent": "wa-bridge/0.1" },
      });
    } catch {
      throw new BridgeError(502, "MEDIA_FETCH_FAILED", "No se pudo descargar el archivo remoto.");
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || attempt === MAX_REDIRECTS) {
        throw new BridgeError(400, "INVALID_MEDIA_URL", "Demasiadas redirecciones al descargar el archivo.");
      }
      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      throw new BridgeError(502, "MEDIA_FETCH_FAILED", `El servidor de medios respondió ${response.status}.`);
    }

    const declaredSize = Number(response.headers.get("content-length") ?? 0);
    if (Number.isFinite(declaredSize) && declaredSize > options.maxBytes) {
      throw new BridgeError(
        413,
        "MEDIA_TOO_LARGE",
        `El archivo supera el máximo permitido (${Math.round(options.maxBytes / 1024 / 1024)} MB).`,
      );
    }
    if (!response.body) {
      throw new BridgeError(502, "MEDIA_FETCH_FAILED", "El servidor de medios no envió contenido.");
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > options.maxBytes) {
          await reader.cancel();
          throw new BridgeError(
            413,
            "MEDIA_TOO_LARGE",
            `El archivo supera el máximo permitido (${Math.round(options.maxBytes / 1024 / 1024)} MB).`,
          );
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof BridgeError) throw error;
      throw new BridgeError(502, "MEDIA_FETCH_FAILED", "Se interrumpió la descarga del archivo remoto.");
    }

    if (total === 0) {
      throw new BridgeError(400, "INVALID_MEDIA", "El archivo remoto está vacío.");
    }

    return {
      buffer: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))),
      mimeType:
        response.headers.get("content-type")?.split(";")[0]?.trim() ||
        "application/octet-stream",
      finalUrl: current.toString(),
    };
  }

  throw new BridgeError(400, "INVALID_MEDIA_URL", "No se pudo descargar el archivo remoto.");
}
