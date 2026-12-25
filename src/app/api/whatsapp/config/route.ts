import { NextResponse, type NextRequest } from "next/server";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import {
  authenticateWhatsAppRequest,
  whatsappErrorResponse,
  type WhatsAppActor,
} from "@/lib/whatsapp/server-auth";
import {
  baileysBuildEnabled,
  decryptMetaConfig,
  fallbackPublicWhatsAppConfig,
  isEncryptionKeyConfigured,
  isMetaConfigStored,
  loadPublicWhatsAppConfig,
  loadWhatsAppConfigRow,
  markMetaConfigError,
  metaBuildEnabled,
} from "@/lib/whatsapp/meta/config";
import {
  getMetaGraphBaseUrl,
  getMetaGraphVersion,
  getWhatsAppAdminClient,
  isUuid,
  writeWhatsAppAudit,
} from "@/lib/whatsapp/meta/server";
import { encryptSecret } from "@/lib/whatsapp/meta/crypto";
import { WhatsAppServerError, MetaGraphError } from "@/lib/whatsapp/meta/errors";
import { getMetaPhoneNumberInfo } from "@/lib/whatsapp/metaWhatsAppService";
import {
  noStoreJson,
  readJsonObject,
  requireAdminActor,
  whatsappServerErrorResponse,
} from "@/lib/whatsapp/meta/route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface MetaInput {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  businessPhoneE164: string;
}

function parseMetaInput(value: unknown): MetaInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WhatsAppServerError(400, "INVALID_META_CONFIG", "Faltan los datos de configuración de Meta.");
  }
  const input = value as Record<string, unknown>;
  const text = (key: string): string => {
    if (typeof input[key] !== "string" || !input[key].trim()) {
      throw new WhatsAppServerError(400, "INVALID_META_CONFIG", `El campo ${key} es obligatorio.`);
    }
    return input[key].trim();
  };
  const phoneNumberId = text("phoneNumberId");
  const wabaId = text("wabaId");
  const accessToken = text("accessToken");
  const appSecret = text("appSecret");
  const verifyToken = text("verifyToken");
  const businessPhoneRaw = text("businessPhoneE164");

  if (!/^[0-9]{5,30}$/.test(phoneNumberId)) {
    throw new WhatsAppServerError(400, "INVALID_PHONE_NUMBER_ID", "phone_number_id debe ser el ID numérico del número en Meta.");
  }
  if (!/^[0-9]{5,30}$/.test(wabaId)) {
    throw new WhatsAppServerError(400, "INVALID_WABA_ID", "waba_id debe ser el ID numérico de la WhatsApp Business Account.");
  }
  if (accessToken.length > 8_192) {
    throw new WhatsAppServerError(400, "INVALID_ACCESS_TOKEN", "El access_token de Meta es demasiado largo.");
  }
  if (appSecret.length < 16 || /\s/.test(appSecret)) {
    throw new WhatsAppServerError(400, "INVALID_APP_SECRET", "El app_secret de Meta no es válido.");
  }
  if (verifyToken.length < 32) {
    throw new WhatsAppServerError(400, "INVALID_VERIFY_TOKEN", "El verify_token debe tener al menos 32 caracteres.");
  }
  const parsedPhone = parsePhoneNumberFromString(businessPhoneRaw);
  if (!parsedPhone?.isValid()) {
    throw new WhatsAppServerError(400, "INVALID_BUSINESS_PHONE", "El teléfono empresarial no es un número E.164 válido.");
  }
  return {
    phoneNumberId,
    wabaId,
    accessToken,
    appSecret,
    verifyToken,
    businessPhoneE164: parsedPhone.number,
  };
}

function graphConfigFromInput(input: MetaInput) {
  return {
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    accessToken: input.accessToken,
    graphVersion: getMetaGraphVersion(),
    graphBaseUrl: getMetaGraphBaseUrl(),
  };
}

async function assertMetaTokenWorks(input: MetaInput) {
  try {
    return await getMetaPhoneNumberInfo(graphConfigFromInput(input));
  } catch (error) {
    if (error instanceof MetaGraphError) {
      throw new WhatsAppServerError(
        400,
        error.code,
        `Meta rechazó el access_token o el phone_number_id: ${error.message}`,
      );
    }
    throw error;
  }
}

async function adminActor(
  request: NextRequest,
): Promise<WhatsAppActor | NextResponse> {
  const actor = await authenticateWhatsAppRequest(request);
  if (actor instanceof NextResponse) return actor;
  if (actor.role !== "ADMIN") {
    return whatsappErrorResponse(403, "FORBIDDEN", "Solo el dueño puede administrar la configuración de WhatsApp.");
  }
  return actor;
}

export async function GET(request: NextRequest): Promise<Response> {
  const actor = await adminActor(request);
  if (actor instanceof NextResponse) return actor;

  if (!getWhatsAppAdminClient()) {
    return noStoreJson(fallbackPublicWhatsAppConfig());
  }

  try {
    return noStoreJson(await loadPublicWhatsAppConfig());
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}

export async function PUT(request: NextRequest): Promise<Response> {
  const actor = await adminActor(request);
  if (actor instanceof NextResponse) return actor;
  const sameOrigin = requireAdminActor(request, actor);
  if (sameOrigin instanceof NextResponse) return sameOrigin;

  const body = await readJsonObject(request);
  if (body instanceof NextResponse) return body;

  if (!getWhatsAppAdminClient()) {
    return whatsappErrorResponse(
      503,
      "SUPABASE_SERVICE_ROLE_MISSING",
      "La configuración de WhatsApp requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.",
    );
  }

  try {
    const current = await loadWhatsAppConfigRow();
    let nextMode: "baileys" | "meta" | null = null;
    if (body.mode !== undefined) {
      if (body.mode !== "baileys" && body.mode !== "meta") {
        throw new WhatsAppServerError(400, "INVALID_MODE", "El modo debe ser baileys o meta.");
      }
      nextMode = body.mode;
      if (nextMode === "meta" && !metaBuildEnabled()) {
        throw new WhatsAppServerError(400, "META_DISABLED", "Meta Cloud API no está habilitado en este build.");
      }
      if (nextMode === "baileys" && !baileysBuildEnabled()) {
        throw new WhatsAppServerError(400, "BAILEYS_DISABLED", "Baileys no está habilitado en este build.");
      }
    }

    let metaInput: MetaInput | null = null;
    if (body.meta !== undefined) {
      if (!isEncryptionKeyConfigured()) {
        throw new WhatsAppServerError(
          503,
          "ENCRYPTION_KEY_MISSING",
          "Falta ENCRYPTION_KEY. Configura una clave de 32 bytes antes de guardar credenciales de Meta.",
        );
      }
      metaInput = parseMetaInput(body.meta);
    }

    let phoneInfo: Awaited<ReturnType<typeof getMetaPhoneNumberInfo>> | null = null;
    if (metaInput) {
      phoneInfo = await assertMetaTokenWorks(metaInput);
    } else if (nextMode === "meta") {
      if (!isMetaConfigStored(current)) {
        throw new WhatsAppServerError(
          400,
          "META_NOT_CONFIGURED",
          "Guarda y valida las credenciales de Meta antes de activar ese modo.",
        );
      }
      const decrypted = decryptMetaConfig(current);
      try {
        phoneInfo = await getMetaPhoneNumberInfo({
          phoneNumberId: decrypted.phoneNumberId,
          wabaId: decrypted.wabaId,
          accessToken: decrypted.accessToken,
          graphVersion: decrypted.graphVersion,
          graphBaseUrl: decrypted.graphBaseUrl,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Meta rechazó la configuración guardada.";
        await markMetaConfigError(message);
        throw error;
      }
    }

    if (!metaInput && !nextMode) {
      throw new WhatsAppServerError(400, "NO_CHANGES", "No se recibieron cambios para guardar.");
    }

    const now = new Date().toISOString();
    const actorId = isUuid(actor.id) ? actor.id : null;
    const updates: Record<string, unknown> = {
      id: "default",
      updated_at: now,
      updated_by: actorId,
    };
    if (metaInput) {
      updates.meta_phone_number_id = metaInput.phoneNumberId;
      updates.meta_waba_id = metaInput.wabaId;
      updates.meta_access_token_encrypted = encryptSecret(metaInput.accessToken);
      updates.meta_app_secret_encrypted = encryptSecret(metaInput.appSecret);
      updates.meta_verify_token_encrypted = encryptSecret(metaInput.verifyToken);
      updates.meta_business_phone_e164 = metaInput.businessPhoneE164;
      updates.meta_configured_at = now;
      updates.meta_last_checked_at = now;
      updates.meta_last_error = null;
      if (phoneInfo) {
        updates.meta_display_phone = phoneInfo.displayPhoneNumber;
        updates.meta_verified_name = phoneInfo.verifiedName;
      }
    }
    if (nextMode) {
      updates.mode = nextMode;
    }
    if (nextMode === "meta") {
      updates.meta_last_checked_at = now;
      updates.meta_last_error = null;
      if (phoneInfo) {
        updates.meta_display_phone = phoneInfo.displayPhoneNumber;
        updates.meta_verified_name = phoneInfo.verifiedName;
      }
    }

    const client = getWhatsAppAdminClient();
    if (!client) {
      throw new WhatsAppServerError(503, "SUPABASE_SERVICE_ROLE_MISSING", "Falta el cliente administrativo de Supabase.");
    }
    const { error } = await client.from("whatsapp_config").upsert(updates, { onConflict: "id" });
    if (error) {
      throw new WhatsAppServerError(503, "WHATSAPP_CONFIG_SAVE_FAILED", `No se pudo guardar la configuración: ${error.message}`);
    }

    if (metaInput) {
      await writeWhatsAppAudit({
        action: "WHATSAPP_META_CONFIG_SAVED",
        entity: "whatsapp_config",
        entityId: "default",
        actor,
        details: {
          phoneNumberId: metaInput.phoneNumberId,
          wabaId: metaInput.wabaId,
          businessPhoneE164: metaInput.businessPhoneE164,
          verifyTokenConfigured: true,
        },
      });
    }
    if (nextMode && nextMode !== (current?.mode ?? "baileys")) {
      await writeWhatsAppAudit({
        action: "WHATSAPP_MODE_CHANGED",
        entity: "whatsapp_config",
        entityId: "default",
        actor,
        details: { from: current?.mode ?? "baileys", to: nextMode },
      });
    }

    return noStoreJson(await loadPublicWhatsAppConfig());
  } catch (error) {
    return whatsappServerErrorResponse(error);
  }
}
