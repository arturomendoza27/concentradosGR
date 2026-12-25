"use client";

import { useEffect } from "react";
import { SerwistProvider } from "@serwist/next/react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useAppStore } from "@/lib/app-store";
import { LoadingScreen } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";

function BootError() {
  const error = useAppStore((state) => state.error);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-cream px-6">
      <div className="w-full max-w-md rounded-3xl border border-ink/[0.06] bg-white p-7 text-center shadow-card">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-danger">
          <AlertTriangle className="h-6 w-6" aria-hidden />
        </div>
        <h1 className="font-display text-2xl font-semibold text-ink">No pudimos abrir el almacén local</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink/55">{error}</p>
        <p className="mt-3 text-xs leading-relaxed text-ink/40">
          Verifica que el almacenamiento del navegador esté disponible. En modo privado algunos navegadores bloquean IndexedDB.
        </p>
        <Button
          className="mt-5"
          fullWidth
          leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
          onClick={() => {
            useAppStore.setState({ error: null, loading: false, ready: false });
            void useAppStore.getState().bootstrap();
          }}
        >
          Reintentar
        </Button>
      </div>
    </div>
  );
}

type SerwistMessageClient = { messageSW: (message: unknown) => Promise<unknown> };

/**
 * SerwistProvider's built-in navigation cache posts the URL argument from
 * history.pushState directly. Next.js sometimes passes a URL object, which some
 * browsers refuse to structured-clone. We disable that helper and cache the
 * string href ourselves, keeping the same CACHE_URLS protocol.
 */
function NavigationCache() {
  useEffect(() => {
    const cacheUrl = (input?: string | URL | null) => {
      if (!input || !navigator.onLine) return;
      try {
        const href = typeof input === "string" ? input : input instanceof URL ? input.href : String(input);
        const url = new URL(href, window.location.origin);
        if (url.origin !== window.location.origin) return;
        const client = (window as typeof window & { serwist?: SerwistMessageClient }).serwist;
        if (!client) return;
        void client
          .messageSW({ type: "CACHE_URLS", payload: { urlsToCache: [url.href] } })
          .catch(() => undefined);
      } catch {
        // Caching the current page is an enhancement, never a blocker.
      }
    };
    const originalPush = history.pushState.bind(history);
    const originalReplace = history.replaceState.bind(history);
    history.pushState = (data: unknown, unused: string, url?: string | URL | null) => {
      originalPush(data, unused, url);
      cacheUrl(url);
    };
    history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => {
      originalReplace(data, unused, url);
      cacheUrl(url);
    };
    const onOnline = () => cacheUrl(window.location.href);
    window.addEventListener("online", onOnline);
    const firstTimer = window.setTimeout(() => cacheUrl(window.location.href), 1200);
    return () => {
      history.pushState = originalPush;
      history.replaceState = originalReplace;
      window.removeEventListener("online", onOnline);
      window.clearTimeout(firstTimer);
    };
  }, []);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const ready = useAppStore((state) => state.ready);
  const error = useAppStore((state) => state.error);

  useEffect(() => {
    void useAppStore.getState().bootstrap();
  }, []);

  if (error) return <BootError />;
  if (!ready) return <LoadingScreen label="Preparando inventario, caja y catálogo…" />;

  return (
    <SerwistProvider
      swUrl="/sw.js"
      disable={process.env.NODE_ENV === "development"}
      cacheOnNavigation={false}
      reloadOnOnline={false}
    >
      <NavigationCache />
      {children}
      <Toaster />
    </SerwistProvider>
  );
}
