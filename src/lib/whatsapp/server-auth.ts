import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Role } from "@/lib/domain/types";

export interface WhatsAppActor {
  id: string;
  role: Role;
  name: string;
}

function isRole(value: unknown): value is Role {
  return value === "ADMIN" || value === "CASHIER" || value === "WAREHOUSE";
}

export function whatsappErrorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export function isSameOriginWhatsAppRequest(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const forwardedHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  if (forwardedHost && origin === `${forwardedProto}://${forwardedHost}`) return true;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      if (origin === new URL(appUrl).origin) return true;
    } catch {
      // Invalid app URL; fall through to reject.
    }
  }
  return false;
}

/**
 * Server-side authentication for Next.js routes that need the bridge. The PWA
 * sends the Supabase access token in the Authorization header. The admin-only
 * endpoints are enforced by the routes themselves. Development mode can bypass
 * Supabase ONLY with the explicit WA_DEV_ALLOW_UNAUTHENTICATED=true flag.
 */
export async function authenticateWhatsAppRequest(
  request: NextRequest,
): Promise<WhatsAppActor | NextResponse> {
  if (process.env.WA_DEV_ALLOW_UNAUTHENTICATED === "true") {
    return { id: "dev", role: "ADMIN", name: "Modo desarrollo" };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return whatsappErrorResponse(
      503,
      "WA_AUTH_NOT_CONFIGURED",
      "Supabase Auth no está configurado. El WhatsApp vinculado requiere usuarios autenticados.",
    );
  }

  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) {
    return whatsappErrorResponse(401, "UNAUTHORIZED", "Inicia sesión para usar el WhatsApp vinculado.");
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) return whatsappErrorResponse(401, "UNAUTHORIZED", "Sesión de Supabase inválida.");

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) {
    return whatsappErrorResponse(401, "UNAUTHORIZED", "La sesión de Supabase expiró. Vuelve a iniciar sesión.");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role,full_name")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError || !isRole(profile?.role)) {
    return whatsappErrorResponse(403, "PROFILE_REQUIRED", "Tu usuario no tiene un perfil de tienda válido.");
  }

  const fullName = typeof profile.full_name === "string" && profile.full_name.trim() ? profile.full_name.trim() : "Usuario";
  return { id: userData.user.id, role: profile.role, name: fullName };
}
