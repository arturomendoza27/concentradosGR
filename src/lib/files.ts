"use client";

import { db } from "@/lib/db/db";
import { newId } from "@/lib/domain/ids";
import type { Attachment } from "@/lib/domain/types";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";

export const INVOICE_BUCKET = "invoices";

/**
 * Upload the original invoice to Supabase Storage and register its metadata.
 * Best-effort: an offline or unconfigured device keeps the file locally and
 * the sync engine retries later.
 */
export async function uploadAttachmentToSupabase(attachment: Attachment): Promise<Attachment> {
  if (!isSupabaseConfigured()) return attachment;
  const client = getSupabaseBrowserClient();
  const session = await client.auth.getSession();
  const user = session.data.session?.user;
  if (!user) return attachment;

  const safeName =
    attachment.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-100) || "factura";
  const path = attachment.storagePath ?? `${user.id}/${attachment.id}/${safeName}`;
  const upload = await client.storage.from(INVOICE_BUCKET).upload(path, attachment.blob, {
    contentType: attachment.type || "application/octet-stream",
    upsert: true,
  });
  if (upload.error) throw upload.error;

  const metadata = await client.from("attachments").upsert(
    {
      id: attachment.id,
      name: attachment.name,
      mime_type: attachment.type || "application/octet-stream",
      size_bytes: attachment.size,
      storage_path: path,
      owner_id: user.id,
      created_at: attachment.createdAt,
    },
    { onConflict: "id" },
  );
  if (metadata.error) throw metadata.error;

  const updated: Attachment = { ...attachment, uploaded: true, storagePath: path };
  await db.attachments.put(updated);
  return updated;
}

/** Store an invoice photo/PDF in IndexedDB so it remains available offline. */
export async function storeAttachment(file: File): Promise<Attachment> {
  const attachment: Attachment = {
    id: newId(),
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    blob: file,
    createdAt: new Date().toISOString(),
    uploaded: false,
    storagePath: null,
  };
  await db.attachments.add(attachment);
  if (isSupabaseConfigured() && typeof navigator !== "undefined" && navigator.onLine) {
    try {
      return await uploadAttachmentToSupabase(attachment);
    } catch {
      // Keep the local copy; the sync loop will retry the upload.
    }
  }
  return attachment;
}

export async function getAttachment(id: string): Promise<Attachment | undefined> {
  return db.attachments.get(id);
}

export async function openAttachment(id: string): Promise<boolean> {
  const attachment = await db.attachments.get(id);
  if (!attachment) return false;
  const url = URL.createObjectURL(attachment.blob);
  window.open(url, "_blank", "noopener,noreferrer");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
