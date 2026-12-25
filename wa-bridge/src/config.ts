import "dotenv/config";
import { z } from "zod";

const emptyToUndefined = (value: unknown) => (value === "" || value === undefined ? undefined : value);

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().min(1).default("0.0.0.0"),
  WA_BRIDGE_TOKEN: z.string().min(16, "WA_BRIDGE_TOKEN debe tener al menos 16 caracteres."),
  WA_ALLOWED_ORIGINS: z.string().default(""),
  WA_AUTH_DIR: z.string().min(1).default("./auth_info"),
  WA_SESSION_ID: z.string().min(1).default("default"),
  WA_LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  WA_SUPABASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  WA_SUPABASE_SERVICE_ROLE_KEY: z.string().default(""),
  WA_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  WA_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  WA_MEDIA_MAX_BYTES: z.coerce.number().int().positive().default(8 * 1024 * 1024),
  WA_MAX_BODY_MB: z.coerce.number().positive().default(16),
  WA_SSE_KEEPALIVE_MS: z.coerce.number().int().positive().default(15_000),
  WA_PAIRING_WAIT_MS: z.coerce.number().int().positive().default(15_000),
  WA_PAIRING_IDLE_MS: z.coerce.number().int().positive().default(300_000),
  WA_RECONNECT_BASE_MS: z.coerce.number().int().positive().default(2_000),
  WA_RECONNECT_MAX_MS: z.coerce.number().int().positive().default(60_000),
  WA_AUTO_CONNECT: z.enum(["true", "false"]).default("true"),
  WA_MEDIA_HOST_ALLOWLIST: z.string().default(""),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Configuración inválida de wa-bridge: ${details}`);
}

const values = parsed.data;

export const config = {
  ...values,
  allowedOrigins: values.WA_ALLOWED_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  mediaHostAllowlist: values.WA_MEDIA_HOST_ALLOWLIST.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
  autoConnect: values.WA_AUTO_CONNECT === "true",
  maxBodyBytes: Math.round(values.WA_MAX_BODY_MB * 1024 * 1024),
};
