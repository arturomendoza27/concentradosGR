/// <reference lib="webworker" />
/* eslint-disable no-restricted-globals */

import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

/**
 * Service worker strategies (via Serwist / Workbox):
 * - Next.js build assets and the app shell are precached.
 * - Navigations are network-first with an offline fallback page and
 *   cached RSC responses so client-side routing keeps working offline.
 * - Fonts, images, scripts and styles use Serwist's Next.js default cache.
 * - API/OCR requests are network-only; inventory and sales never depend on them.
 */
const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: defaultCache,
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

serwist.addEventListeners();
