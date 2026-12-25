import { createHmac, timingSafeEqual } from "node:crypto";

export function safeEqualString(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function signMetaWebhookBody(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
}

export function verifyMetaWebhookSignature(
  rawBody: string,
  appSecret: string,
  header: string,
): boolean {
  const provided = header.startsWith("sha256=") ? header.slice("sha256=".length) : "";
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return safeEqualString(expected, provided.toLowerCase());
}
