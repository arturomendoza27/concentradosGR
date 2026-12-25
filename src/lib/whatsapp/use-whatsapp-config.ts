"use client";

import { useCallback, useEffect, useState } from "react";
import { getWhatsAppConfig } from "./api";
import type { WhatsAppConfigPublic } from "./types";

export interface UseWhatsAppConfigResult {
  config: WhatsAppConfigPublic | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setConfig: (config: WhatsAppConfigPublic) => void;
}

export function useWhatsAppConfig(enabled = true): UseWhatsAppConfigResult {
  const [config, setConfig] = useState<WhatsAppConfigPublic | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getWhatsAppConfig();
      setConfig(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo leer la configuración de WhatsApp.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [enabled, refresh]);

  return { config, loading, error, refresh, setConfig };
}
