import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Role } from "@/lib/domain/types";
import { WhatsAppServerError } from "./errors";

export interface ServerActor {
  id: string;
  name: string;
  role: Role;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_PATTERN.test(value));
}

export function getWhatsAppAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRole) return null;
  return createClient(url, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function requireWhatsAppAdminClient(): SupabaseClient {
  const client = getWhatsAppAdminClient();
  if (!client) {
    throw new WhatsAppServerError(
      503,
      "SUPABASE_SERVICE_ROLE_MISSING",
      "SUPABASE_SERVICE_ROLE_KEY no está configurado. La configuración y el webhook de Meta requieren acceso server-side a Supabase.",
    );
  }
  return client;
}

export function getMetaGraphVersion(): string {
  return process.env.META_GRAPH_VERSION?.trim() || "v27.0";
}

export function getMetaGraphBaseUrl(): string {
  return (process.env.META_GRAPH_BASE_URL?.trim() || "https://graph.facebook.com").replace(/\/+$/, "");
}

export interface WhatsAppAuditInput {
  action: string;
  entity: string;
  entityId: string;
  actor: ServerActor;
  details: Record<string, unknown>;
  deviceId?: string | null;
}

export async function writeWhatsAppAudit(input: WhatsAppAuditInput): Promise<void> {
  const client = getWhatsAppAdminClient();
  if (!client) return;
  try {
    await client.from("audit_logs").insert({
      id: randomUUID(),
      action: input.action,
      entity: input.entity,
      entity_id: input.entityId,
      actor_id: input.actor.id,
      actor_name: input.actor.name,
      role: input.actor.role,
      details: JSON.stringify(input.details),
      created_at: new Date().toISOString(),
      device_id: input.deviceId ?? null,
    });
  } catch {
    // Audit is best-effort and must not break the user operation.
  }
}
