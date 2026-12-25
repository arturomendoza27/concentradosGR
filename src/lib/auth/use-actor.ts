"use client";

import { useMemo } from "react";
import { useAppStore } from "@/lib/app-store";
import type { Actor } from "@/lib/domain/types";
import { useAuthStore } from "./auth-store";

/** Current actor for domain operations. Null until hydration/bootstrap completes. */
export function useActor(): Actor | null {
  const user = useAuthStore((state) => state.user);
  const deviceId = useAppStore((state) => state.deviceId);
  return useMemo(() => {
    if (!user || !deviceId) return null;
    return { id: user.id, name: user.name, role: user.role, deviceId };
  }, [user, deviceId]);
}
