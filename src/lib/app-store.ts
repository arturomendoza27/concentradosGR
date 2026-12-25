"use client";

import { create } from "zustand";
import { ensureSeeded } from "@/lib/db/seed";
import { errorMessage } from "@/lib/domain/errors";
import { DEFAULT_BUSINESS, getBusinessSettings, saveBusinessSettings } from "@/lib/domain/meta";
import type { Actor, BusinessSettings } from "@/lib/domain/types";
import { getDeviceId } from "@/lib/domain/meta";
import { setActiveCurrency } from "@/lib/format";

interface AppState {
  ready: boolean;
  loading: boolean;
  error: string | null;
  business: BusinessSettings;
  deviceId: string | null;
  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  updateBusiness: (settings: BusinessSettings, actor: Actor) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  loading: false,
  error: null,
  business: DEFAULT_BUSINESS,
  deviceId: null,

  bootstrap: async () => {
    if (get().ready || get().loading) return;
    set({ loading: true, error: null });
    try {
      await ensureSeeded();
      const [deviceId, business] = await Promise.all([getDeviceId(), getBusinessSettings()]);
      setActiveCurrency(business.currency, business.locale);
      set({ deviceId, business, ready: true, loading: false, error: null });
    } catch (error) {
      set({ error: errorMessage(error), loading: false });
    }
  },

  refresh: async () => {
    const [deviceId, business] = await Promise.all([getDeviceId(), getBusinessSettings()]);
    setActiveCurrency(business.currency, business.locale);
    set({ deviceId, business });
  },

  updateBusiness: async (business, actor) => {
    await saveBusinessSettings(business, actor);
    setActiveCurrency(business.currency, business.locale);
    set({ business });
  },
}));
