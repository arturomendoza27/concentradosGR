import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "pino";
import { config } from "./config.js";
import type { WhatsAppSessionSnapshot } from "./types.js";

export type SessionMetadataSync = (snapshot: WhatsAppSessionSnapshot) => void;

/**
 * The bridge owns the WhatsApp session, so it is the only process that updates
 * wa_sessions. It uses the service-role key; the key never leaves the bridge.
 * If Supabase is not configured the bridge still works with its local volume.
 */
export function createSessionMetadataSync(logger: Logger): SessionMetadataSync {
  if (!config.WA_SUPABASE_URL || !config.WA_SUPABASE_SERVICE_ROLE_KEY) {
    logger.info("Session metadata sync to Supabase is disabled (missing service-role configuration).");
    return () => undefined;
  }

  const client: SupabaseClient = createClient(
    config.WA_SUPABASE_URL,
    config.WA_SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    },
  );

  return (snapshot) => {
    void upsertSession(client, snapshot, logger);
  };
}

async function upsertSession(
  client: SupabaseClient,
  snapshot: WhatsAppSessionSnapshot,
  logger: Logger,
): Promise<void> {
  try {
    const { error } = await client.from("wa_sessions").upsert(
      {
        id: config.WA_SESSION_ID,
        status: snapshot.status,
        phone_number: snapshot.phoneNumber,
        push_name: snapshot.pushName,
        linked_at: snapshot.linkedAt,
        last_error: snapshot.lastError,
        updated_at: snapshot.updatedAt,
      },
      { onConflict: "id" },
    );
    if (error) {
      logger.warn({ error: error.message }, "Could not persist wa_sessions metadata");
    }
  } catch (error) {
    logger.warn({ error }, "Could not persist wa_sessions metadata");
  }
}
