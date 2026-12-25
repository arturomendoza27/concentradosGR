"use client";

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  Clock3,
  History,
  Lock,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { db } from "@/lib/db/db";
import { CASH_MOVEMENT_LABELS } from "@/lib/domain/labels";
import { can } from "@/lib/domain/permissions";
import { formatDateTime, formatMoney, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CashMovement, CashSession } from "@/lib/domain/types";
import { useAuthStore } from "@/lib/auth/auth-store";
import { useActor } from "@/lib/auth/use-actor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/ui/misc";
import { OpenCashModal } from "@/components/pos/open-cash-modal";
import { CashMovementModal, CloseCashModal } from "@/components/cash/cash-modals";
import { PermissionDenied } from "@/components/auth/permission-denied";

interface CashData {
  sessions: CashSession[];
  active: CashSession | null;
  closed: CashSession[];
  movements: CashMovement[];
  activeSales: Array<{ totalCents: number; creditCents: number }>;
}

function signedMoney(cents: number): string {
  return `${cents > 0 ? "+" : ""}${formatMoney(cents)}`;
}

function MovementRow({ movement, compact = false }: { movement: CashMovement; compact?: boolean }) {
  const positive = movement.amountCents >= 0;
  return (
    <div className={cn("flex items-center gap-3", compact ? "py-2" : "py-3")}>
      <span
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
          positive ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600",
        )}
      >
        {movement.type === "SALE" ? (
          <ReceiptText className="h-4 w-4" aria-hidden />
        ) : positive ? (
          <ArrowDownToLine className="h-4 w-4" aria-hidden />
        ) : (
          <ArrowUpFromLine className="h-4 w-4" aria-hidden />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{CASH_MOVEMENT_LABELS[movement.type]}</p>
        <p className="mt-0.5 truncate text-xs text-ink/45">
          {movement.reason ?? "Sin descripción"} · {formatTime(movement.createdAt)}
        </p>
      </div>
      <p className={cn("shrink-0 text-sm font-bold", positive ? "text-emerald-700" : "text-red-600")}>
        {signedMoney(movement.amountCents)}
      </p>
    </div>
  );
}

export default function CashPage() {
  const user = useAuthStore((state) => state.user);
  const actor = useActor();
  const role = user?.role ?? "CASHIER";

  const data = useLiveQuery<CashData>(async () => {
    const sessions = await db.cashSessions.toArray();
    const active = sessions.filter((session) => session.status === "OPEN").sort((a, b) => b.openedAt.localeCompare(a.openedAt))[0] ?? null;
    const closed = sessions
      .filter((session) => session.status === "CLOSED")
      .sort((a, b) => (b.closedAt ?? b.openedAt).localeCompare(a.closedAt ?? a.openedAt));
    const ids = sessions.map((session) => session.id);
    const movements = ids.length ? await db.cashMovements.where("cashSessionId").anyOf(ids).toArray() : [];
    const activeSales = active
      ? (await db.sales.where("cashSessionId").equals(active.id).toArray()).map((sale) => ({
          totalCents: sale.totalCents,
          creditCents: sale.creditCents,
        }))
      : [];
    return { sessions, active, closed, movements, activeSales };
  }, []);

  const [openCash, setOpenCash] = useState(false);
  const [movementType, setMovementType] = useState<"CASH_IN" | "CASH_OUT" | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);

  const active = data?.active ?? null;
  const activeMovements = useMemo(
    () =>
      (data?.movements ?? [])
        .filter((movement) => movement.cashSessionId === active?.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [data?.movements, active?.id],
  );

  if (!user) return null;
  if (!can(role, "cash.manage")) {
    return (
      <PermissionDenied
        title="La caja es del dueño o del cajero"
        description="Tu rol actual no permite abrir turnos, registrar movimientos ni cerrar caja."
      />
    );
  }

  if (!data) {
    return (
      <div className="space-y-6">
        <div className="h-20 animate-pulse rounded-3xl bg-white/70" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-28 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
      </div>
    );
  }

  const expectedCents = active
    ? active.openingFloatCents +
      data.movements.filter((movement) => movement.cashSessionId === active.id).reduce((sum, movement) => sum + movement.amountCents, 0)
    : 0;
  const cashSalesCents = activeMovements
    .filter((movement) => movement.type === "SALE")
    .reduce((sum, movement) => sum + movement.amountCents, 0);
  const manualNetCents = activeMovements
    .filter((movement) => movement.type !== "SALE")
    .reduce((sum, movement) => sum + movement.amountCents, 0);
  const salesTotalCents = data.activeSales.reduce((sum, sale) => sum + sale.totalCents, 0);
  const salesCreditCents = data.activeSales.reduce((sum, sale) => sum + sale.creditCents, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Tesorería"
        title="Caja"
        description="Abre el turno con su base, registra ingresos y egresos, y cierra contando el efectivo. La diferencia queda auditada con tu usuario."
        actions={
          !active ? (
            <Button variant="primary" size="md" leftIcon={<Wallet className="h-4 w-4" aria-hidden />} onClick={() => setOpenCash(true)}>
              Abrir turno
            </Button>
          ) : null
        }
      />

      {!active ? (
        <Card className="mb-6 overflow-hidden">
          <div className="flex flex-col items-start gap-5 p-6 sm:flex-row sm:items-center sm:p-8">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl bg-stone-100 text-ink/35">
              <Lock className="h-7 w-7" aria-hidden />
            </span>
            <div className="flex-1">
              <h2 className="font-display text-2xl font-semibold text-ink">La caja está cerrada</h2>
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink/55">
                Abre un nuevo turno para cobrar en el POS. Necesitas registrar el efectivo inicial; si no hay base, puedes
                abrir con cero.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="primary" leftIcon={<Wallet className="h-4 w-4" aria-hidden />} onClick={() => setOpenCash(true)}>
                  Abrir nuevo turno
                </Button>
                {data.closed.length > 0 ? (
                  <a
                    href="#historial"
                    className="inline-flex h-12 items-center gap-2 rounded-2xl border border-ink/10 bg-white px-4 text-sm font-semibold text-ink/55 transition hover:bg-stone-50"
                  >
                    <History className="h-4 w-4" aria-hidden />
                    Ver historial
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Efectivo esperado"
              value={formatMoney(expectedCents)}
              hint={`Base ${formatMoney(active.openingFloatCents)} + movimientos del turno`}
              icon={<Wallet className="h-4 w-4" aria-hidden />}
              tone="forest"
            />
            <StatCard
              label="Ventas del turno"
              value={formatMoney(salesTotalCents)}
              hint={`${data.activeSales.length} venta(s) · ${formatMoney(salesCreditCents)} a crédito`}
              icon={<ReceiptText className="h-4 w-4" aria-hidden />}
              tone="blue"
            />
            <StatCard
              label="Ventas en efectivo"
              value={formatMoney(cashSalesCents)}
              hint="Entran físicamente al cajón"
              icon={<Banknote className="h-4 w-4" aria-hidden />}
              tone="amber"
            />
            <StatCard
              label="Movimientos manuales"
              value={signedMoney(manualNetCents)}
              hint="Ingresos y egresos distintos a ventas"
              icon={<ArrowDownToLine className="h-4 w-4" aria-hidden />}
              tone="neutral"
            />
          </div>

          <Card className="mt-6">
            <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-2xl font-semibold tracking-tight text-ink">{active.number}</h2>
                  <Badge tone="success" dot>
                    Turno abierto
                  </Badge>
                </div>
                <p className="mt-1.5 text-sm text-ink/50">
                  Abierto el {formatDateTime(active.openedAt)} por {active.openedByName}
                </p>
                {active.notes ? <p className="mt-1 text-xs italic text-ink/40">{active.notes}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ArrowDownToLine className="h-4 w-4" aria-hidden />}
                  onClick={() => setMovementType("CASH_IN")}
                >
                  Ingreso
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ArrowUpFromLine className="h-4 w-4" aria-hidden />}
                  onClick={() => setMovementType("CASH_OUT")}
                >
                  Egreso
                </Button>
                <Button variant="danger" size="sm" leftIcon={<Lock className="h-4 w-4" aria-hidden />} onClick={() => setCloseOpen(true)}>
                  Cerrar caja
                </Button>
              </div>
            </div>
            <div className="border-t border-ink/[0.06] px-5 py-2 sm:px-6">
              {activeMovements.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-10 text-center">
                  <Clock3 className="h-6 w-6 text-ink/20" aria-hidden />
                  <p className="text-sm font-semibold text-ink/50">Sin movimientos todavía</p>
                  <p className="text-xs leading-relaxed text-ink/35">Las ventas en efectivo, ingresos y egresos aparecerán aquí.</p>
                </div>
              ) : (
                <div className="divide-y divide-ink/[0.05]">
                  {activeMovements.map((movement) => (
                    <MovementRow key={movement.id} movement={movement} />
                  ))}
                </div>
              )}
            </div>
          </Card>
        </>
      )}

      <Card id="historial" className="mt-6 scroll-mt-24">
        <CardHeader
          title="Historial de cierres"
          description="Cada cierre guarda el efectivo esperado, el contado y la diferencia."
          action={<Badge tone="outline">{data.closed.length} cierre{data.closed.length === 1 ? "" : "s"}</Badge>}
        />
        <div className="p-5 pt-3 sm:p-6 sm:pt-3">
          {data.closed.length === 0 ? (
            <p className="rounded-2xl bg-stone-50 px-4 py-8 text-center text-sm text-ink/45">
              Aún no hay cierres de caja. Cuando cierres el primer turno aparecerá aquí con su arqueo.
            </p>
          ) : (
            <div className="space-y-3">
              {data.closed.map((session) => {
                const difference = session.differenceCents ?? 0;
                const sessionMovements = data.movements
                  .filter((movement) => movement.cashSessionId === session.id)
                  .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
                return (
                  <div key={session.id} className="rounded-2xl border border-ink/[0.06]">
                    <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-display text-xl font-semibold tracking-tight text-ink">{session.number}</p>
                          <Badge tone={difference === 0 ? "success" : difference > 0 ? "warning" : "danger"}>
                            {difference === 0 ? "Cuadrada" : difference > 0 ? `Sobrante ${formatMoney(difference)}` : `Faltante ${formatMoney(Math.abs(difference))}`}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-ink/40">
                          Cerrada el {formatDateTime(session.closedAt ?? session.openedAt)} por {session.closedByName ?? session.openedByName}
                        </p>
                        {session.closeNotes ? <p className="mt-1 text-xs italic text-ink/40">{session.closeNotes}</p> : null}
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink/35">Contado</p>
                        <p className="mt-0.5 font-display text-xl font-semibold text-ink">{formatMoney(session.countedCashCents ?? 0)}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-t border-ink/[0.05] px-4 py-3 text-xs sm:grid-cols-4">
                      <div className="rounded-xl bg-stone-50 px-3 py-2">
                        <p className="text-ink/35">Base</p>
                        <p className="mt-0.5 font-semibold text-ink/65">{formatMoney(session.openingFloatCents)}</p>
                      </div>
                      <div className="rounded-xl bg-stone-50 px-3 py-2">
                        <p className="text-ink/35">Esperado</p>
                        <p className="mt-0.5 font-semibold text-ink/65">{formatMoney(session.expectedCashCents ?? 0)}</p>
                      </div>
                      <div className="rounded-xl bg-stone-50 px-3 py-2">
                        <p className="text-ink/35">Diferencia</p>
                        <p className={cn("mt-0.5 font-semibold", difference === 0 ? "text-emerald-700" : difference > 0 ? "text-amber-700" : "text-red-600")}>
                          {signedMoney(difference)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-stone-50 px-3 py-2">
                        <p className="text-ink/35">Movimientos</p>
                        <p className="mt-0.5 font-semibold text-ink/65">{sessionMovements.length}</p>
                      </div>
                    </div>
                    {sessionMovements.length > 0 ? (
                      <details className="group border-t border-ink/[0.05] px-4">
                        <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-xs font-bold text-forest-700">
                          <History className="h-3.5 w-3.5" aria-hidden />
                          Ver movimientos del turno
                          <span className="ml-auto text-ink/30 transition group-open:rotate-180">⌄</span>
                        </summary>
                        <div className="divide-y divide-ink/[0.05] border-t border-ink/[0.05] pb-2">
                          {sessionMovements.map((movement) => (
                            <MovementRow key={movement.id} movement={movement} compact />
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {!active ? (
        <OpenCashModal
          open={openCash}
          onClose={() => setOpenCash(false)}
          actor={actor}
          purpose="open"
          onOpened={() => setOpenCash(false)}
        />
      ) : null}
      {active && movementType ? (
        <CashMovementModal
          open={Boolean(movementType)}
          onClose={() => setMovementType(null)}
          session={active}
          type={movementType}
          actor={actor}
        />
      ) : null}
      {active ? (
        <CloseCashModal
          open={closeOpen}
          onClose={() => setCloseOpen(false)}
          session={active}
          expectedCents={expectedCents}
          actor={actor}
        />
      ) : null}
    </div>
  );
}
