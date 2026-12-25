import { NextResponse, type NextRequest } from "next/server";
import {
  decryptMetaConfig,
  isMetaConfigStored,
  loadWhatsAppConfigRow,
} from "@/lib/whatsapp/meta/config";
import { processMetaWebhook } from "@/lib/whatsapp/meta/webhook";
import {
  safeEqualString,
  verifyMetaWebhookSignature,
} from "@/lib/whatsapp/meta/signature";
import { whatsappServerErrorResponse } from "@/lib/whatsapp/meta/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RATE_LIMIT_MAX = 600;
const RATE_LIMIT_WINDOW_MS = 60_000;
const buckets = new Map<string, { count: number; resetAt: number }>();

function clientIp(request: NextRequest): string {
  return (request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown").slice(0, 120);
}

function checkRateLimit(key: string): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const now = Date.now();
  if (buckets.size > 5_000) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { ok: true };
  }
  if (current.count >= RATE_LIMIT_MAX) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
  }
  current.count += 1;
  return { ok: true };
}



export async function GET(request: NextRequest): Promise<Response> {
  const mode = request.nextUrl.searchParams.get("hub.mode");
  const token = request.nextUrl.searchParams.get("hub.verify_token");
  const challenge = request.nextUrl.searchParams.get("hub.challenge");
  if (mode !== "subscribe" || !token || !challenge) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  try {
    const row = await loadWhatsAppConfigRow();
    if (!row || !isMetaConfigStored(row) || !row.meta_verify_token_encrypted) {
      return new NextResponse("Forbidden", { status: 403 });
    }
    const { verifyToken } = decryptMetaConfig(row);
    if (!safeEqualString(verifyToken, token)) {
      return new NextResponse("Forbidden", { status: 403 });
    }
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch {
    return new NextResponse("Forbidden", { status: 403 });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const limited = checkRateLimit(clientIp(request));
  if (!limited.ok) {
    return new NextResponse("Too Many Requests", {
      status: 429,
      headers: { "Retry-After": String(limited.retryAfterSeconds) },
    });
  }
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return new NextResponse("Bad Request", { status: 400 });
  }
  if (rawBody.length > 6 * 1024 * 1024) {
    return new NextResponse("Payload Too Large", { status: 413 });
  }
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  if (!signature) {
    console.warn("[whatsapp-webhook] missing X-Hub-Signature-256");
    return new NextResponse("Unauthorized", { status: 401 });
  }

  try {
    const row = await loadWhatsAppConfigRow();
    if (!row || !isMetaConfigStored(row) || !row.meta_app_secret_encrypted) {
      return new NextResponse("Forbidden", { status: 403 });
    }
    const { appSecret } = decryptMetaConfig(row);
    if (!verifyMetaWebhookSignature(rawBody, appSecret, signature)) {
      console.warn("[whatsapp-webhook] invalid signature");
      return new NextResponse("Unauthorized", { status: 401 });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new NextResponse("Bad Request", { status: 400 });
    }
    await processMetaWebhook(payload, { phoneNumberId: row.meta_phone_number_id });
    return new NextResponse("OK", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
