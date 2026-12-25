"use client";

import { useEffect } from "react";
import { isWhatsAppEnabled } from "@/lib/whatsapp/api";
import {
  drainWhatsAppQueue,
  refreshWhatsAppDeliveryStatuses,
} from "@/lib/whatsapp/whatsappService";

/**
 * Drains the local WhatsApp queue while the PWA is open and online, and polls
 * the bridge for delivery receipts of sent messages. The queue itself lives in
 * IndexedDB; this runner does not use browser background sync.
 */
export function WhatsAppQueueRunner() {
  useEffect(() => {
    if (!isWhatsAppEnabled()) return;

    const drain = () => {
      if (navigator.onLine) void drainWhatsAppQueue();
    };
    const refresh = () => {
      if (navigator.onLine) void refreshWhatsAppDeliveryStatuses();
    };

    drain();
    refresh();

    const onOnline = () => {
      drain();
      refresh();
    };
    window.addEventListener("online", onOnline);
    const queueInterval = window.setInterval(drain, 30_000);
    const receiptInterval = window.setInterval(refresh, 90_000);

    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(queueInterval);
      window.clearInterval(receiptInterval);
    };
  }, []);

  return null;
}
