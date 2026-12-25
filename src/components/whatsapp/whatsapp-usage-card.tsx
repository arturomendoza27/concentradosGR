"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { MessageCircle } from "lucide-react";
import { db } from "@/lib/db/db";
import type { WhatsAppLog } from "@/lib/whatsapp/types";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";

interface UsageCounts {
  utility: number;
  marketing: number;
  authentication: number;
  service: number;
  baileys: number;
  total: number;
}

function countLogs(logs: WhatsAppLog[]): UsageCounts {
  const counts: UsageCounts = {
    utility: 0,
    marketing: 0,
    authentication: 0,
    service: 0,
    baileys: 0,
    total: 0,
  };
  for (const log of logs) {
    counts.total += 1;
    if (log.provider !== "meta") {
      counts.baileys += 1;
      continue;
    }
    const category = (log.templateCategory ?? "").toUpperCase();
    if (category === "UTILITY") counts.utility += 1;
    else if (category === "MARKETING") counts.marketing += 1;
    else if (category === "AUTHENTICATION") counts.authentication += 1;
    else counts.service += 1;
  }
  return counts;
}

function Row({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs text-ink/55">
        {label}
        {hint ? <span className="ml-1 text-[10px] text-ink/30">{hint}</span> : null}
      </span>
      <span className="text-xs font-bold text-ink">{value}</span>
    </div>
  );
}

export function WhatsAppUsageCard() {
  const month = new Date();
  const start = new Date(month.getFullYear(), month.getMonth(), 1).toISOString();
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 1).toISOString();
  const logs = useLiveQuery(
    async () => {
      const rows = await db.whatsappLogs.where("createdAt").between(start, end, true, false).toArray();
      return rows.filter((log) => log.status === "sent" || log.status === "delivered");
    },
    [start, end],
  );
  const counts = logs ? countLogs(logs) : null;
  const monthLabel = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" }).format(month);

  return (
    <Card>
      <CardHeader
        title="WhatsApp este mes"
        description={`Envíos exitosos de ${monthLabel} registrados en este dispositivo.`}
        action={
          <Badge tone="neutral">
            <MessageCircle className="mr-1 h-3 w-3" aria-hidden />
            {counts?.total ?? "—"}
          </Badge>
        }
      />
      <div className="px-5 pb-5 sm:px-6 sm:pb-6">
        {!counts ? (
          <div className="h-28 animate-pulse rounded-2xl bg-stone-50" />
        ) : counts.total === 0 ? (
          <p className="rounded-2xl bg-stone-50 px-4 py-5 text-center text-sm text-ink/45">
            Aún no hay envíos exitosos este mes.
          </p>
        ) : (
          <>
            <div className="divide-y divide-ink/[0.04]">
              {counts.baileys > 0 ? <Row label="Baileys (dispositivo vinculado)" value={counts.baileys} /> : null}
              {counts.utility > 0 ? <Row label="Meta · Utility" value={counts.utility} /> : null}
              {counts.marketing > 0 ? <Row label="Meta · Marketing" value={counts.marketing} /> : null}
              {counts.authentication > 0 ? <Row label="Meta · Authentication" value={counts.authentication} /> : null}
              {counts.service > 0 ? <Row label="Meta · Servicio / texto libre" value={counts.service} /> : null}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-ink/35">
              Meta cobra por conversación o mensaje según categoría y país. Este contador no calcula dinero; consulta la
              tarifa vigente en el panel de Meta.
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
