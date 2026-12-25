"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Role } from "@/lib/domain/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export type AuthMode = "demo" | "supabase";

export interface AuthUser {
  id: string;
  name: string;
  email?: string | null;
  role: Role;
  mode: AuthMode;
}

interface AuthState {
  user: AuthUser | null;
  loginDemo: (role: Role) => void;
  loginSupabase: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
}

const DEMO_USERS: Record<Role, AuthUser> = {
  ADMIN: { id: "demo-admin", name: "Dueño de la tienda", role: "ADMIN", mode: "demo" },
  CASHIER: { id: "demo-cashier", name: "Cajero de mostrador", role: "CASHIER", mode: "demo" },
  WAREHOUSE: { id: "demo-warehouse", name: "Auxiliar de bodega", role: "WAREHOUSE", mode: "demo" },
};

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      loginDemo: (role) => set({ user: DEMO_USERS[role] }),
      loginSupabase: async (email, password) => {
        try {
          const supabase = getSupabaseBrowserClient();
          const { data, error } = await supabase.auth.signInWithPassword({ email, password });
          if (error) return { ok: false, error: error.message };
          const authUser = data.user;
          if (!authUser) return { ok: false, error: "No se pudo iniciar sesión." };
          const profile = await supabase
            .from("profiles")
            .select("role, full_name")
            .eq("id", authUser.id)
            .maybeSingle();
          const role = (profile.data?.role as Role | undefined) ?? "CASHIER";
          set({
            user: {
              id: authUser.id,
              name: profile.data?.full_name ?? authUser.email ?? "Usuario",
              email: authUser.email,
              role,
              mode: "supabase",
            },
          });
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "No se pudo iniciar sesión." };
        }
      },
      logout: async () => {
        set({ user: null });
        try {
          const supabase = getSupabaseBrowserClient();
          await supabase.auth.signOut();
        } catch {
          // Local-only mode has no remote session.
        }
      },
    }),
    {
      name: "concentradosgr-auth",
      version: 1,
      partialize: (state) => ({ user: state.user }),
    },
  ),
);
