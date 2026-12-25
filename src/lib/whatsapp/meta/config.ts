import {
  getMetaGraphBaseUrl,
  getMetaGraphVersion,
  requireWhatsAppAdminClient,
} from "./server";
import { decryptSecret } from "./crypto";
import { WhatsAppServerError } from "./errors";
import type {
  WhatsAppConfigPublic,
  WhatsAppMetaPublicConfig,
  WhatsAppProvider,
} from "../types";
import type { MetaGraphConfig } from "../metaWhatsAppService";

export interface WhatsAppConfigRow {
  id: string;
  mode: WhatsAppProvider;
  meta_phone_number_id: string | null;
  meta_waba_id: string | null;
  meta_access_token_encrypted: string | null;
  meta_app_secret_encrypted: string | null;
  meta_verify_token_encrypted: string | null;
  meta_business_phone_e164: string | null;
  meta_display_phone: string | null;
  meta_verified_name: string | null;
  meta_configured_at: string | null;
  meta_last_checked_at: string | null;
  meta_last_error: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

export interface DecryptedMetaConfig {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  businessPhoneE164: string;
  graphVersion: string;
  graphBaseUrl: string;
}

export function isEncryptionKeyConfigured(): boolean {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (!raw) return false;
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  return key.length === 32;
}

export function metaBuildEnabled(): boolean {
  return process.env.NEXT_PUBLIC_META_WHATSAPP_ENABLED === "true";
}

export function baileysBuildEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WHATSAPP_ENABLED === "true";
}

export async function loadWhatsAppConfigRow(): Promise<WhatsAppConfigRow | null> {
  const client = requireWhatsAppAdminClient();
  const { data, error } = await client
    .from("whatsapp_config")
    .select(
      "id,mode,meta_phone_number_id,meta_waba_id,meta_access_token_encrypted,meta_app_secret_encrypted,meta_verify_token_encrypted,meta_business_phone_e164,meta_display_phone,meta_verified_name,meta_configured_at,meta_last_checked_at,meta_last_error,updated_at,updated_by",
    )
    .eq("id", "default")
    .maybeSingle();
  if (error) {
    throw new WhatsAppServerError(
      503,
      "WHATSAPP_CONFIG_UNAVAILABLE",
      `No se pudo leer la configuración de WhatsApp: ${error.message}`,
    );
  }
  if (!data) return null;
  return data as WhatsAppConfigRow;
}

export function isMetaConfigStored(row: WhatsAppConfigRow | null): row is WhatsAppConfigRow {
  return Boolean(
    row &&
      row.meta_phone_number_id &&
      row.meta_waba_id &&
      row.meta_access_token_encrypted &&
      row.meta_app_secret_encrypted &&
      row.meta_verify_token_encrypted &&
      row.meta_business_phone_e164 &&
      row.meta_configured_at,
  );
}

export function decryptMetaConfig(row: WhatsAppConfigRow): DecryptedMetaConfig {
  if (!isMetaConfigStored(row)) {
    throw new WhatsAppServerError(
      503,
      "META_NOT_CONFIGURED",
      "Completa la configuración de Meta Cloud API antes de usar este proveedor.",
    );
  }
  return {
    phoneNumberId: row.meta_phone_number_id as string,
    wabaId: row.meta_waba_id as string,
    accessToken: decryptSecret(row.meta_access_token_encrypted),
    appSecret: decryptSecret(row.meta_app_secret_encrypted),
    verifyToken: decryptSecret(row.meta_verify_token_encrypted),
    businessPhoneE164: row.meta_business_phone_e164 as string,
    graphVersion: getMetaGraphVersion(),
    graphBaseUrl: getMetaGraphBaseUrl(),
  };
}

function publicMeta(row: WhatsAppConfigRow | null): WhatsAppMetaPublicConfig {
  return {
    phoneNumberId: row?.meta_phone_number_id ?? null,
    wabaId: row?.meta_waba_id ?? null,
    businessPhoneE164: row?.meta_business_phone_e164 ?? null,
    displayPhone: row?.meta_display_phone ?? null,
    verifiedName: row?.meta_verified_name ?? null,
    configured: isMetaConfigStored(row),
    configuredAt: row?.meta_configured_at ?? null,
    lastCheckedAt: row?.meta_last_checked_at ?? null,
    lastError: row?.meta_last_error ?? null,
    hasAccessToken: Boolean(row?.meta_access_token_encrypted),
    hasAppSecret: Boolean(row?.meta_app_secret_encrypted),
    hasVerifyToken: Boolean(row?.meta_verify_token_encrypted),
  };
}

export async function loadPublicWhatsAppConfig(): Promise<WhatsAppConfigPublic> {
  const row = await loadWhatsAppConfigRow();
  return publicConfigFromRow(row);
}

export function fallbackPublicWhatsAppConfig(): WhatsAppConfigPublic {
  return publicConfigFromRow(null);
}

function publicConfigFromRow(row: WhatsAppConfigRow | null): WhatsAppConfigPublic {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  return {
    mode: row?.mode ?? "baileys",
    meta: publicMeta(row),
    baileysEnabledByBuild: baileysBuildEnabled(),
    metaEnabledByBuild: metaBuildEnabled(),
    encryptionKeyConfigured: isEncryptionKeyConfigured(),
    serviceRoleConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    webhookUrl: appUrl ? `${appUrl}/api/whatsapp/webhook` : null,
    graphVersion: getMetaGraphVersion(),
  };
}

export function metaGraphConfigFromRow(row: WhatsAppConfigRow): MetaGraphConfig {
  if (!isMetaConfigStored(row)) {
    throw new WhatsAppServerError(
      503,
      "META_NOT_CONFIGURED",
      "Completa la configuración de Meta Cloud API antes de usar este proveedor.",
    );
  }
  return {
    phoneNumberId: row.meta_phone_number_id as string,
    wabaId: row.meta_waba_id as string,
    accessToken: decryptSecret(row.meta_access_token_encrypted),
    appSecret: decryptSecret(row.meta_app_secret_encrypted),
    verifyToken: decryptSecret(row.meta_verify_token_encrypted),
    businessPhoneE164: row.meta_business_phone_e164 as string,
    graphVersion: getMetaGraphVersion(),
    graphBaseUrl: getMetaGraphBaseUrl(),
  };
}

export async function markMetaConfigError(message: string): Promise<void> {
  const client = requireWhatsAppAdminClient();
  await client
    .from("whatsapp_config")
    .update({
      meta_last_error: message.slice(0, 2_000),
      meta_last_checked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", "default");
}

export async function markMetaConfigHealthy(): Promise<void> {
  const client = requireWhatsAppAdminClient();
  await client
    .from("whatsapp_config")
    .update({
      meta_last_error: null,
      meta_last_checked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", "default");
}
