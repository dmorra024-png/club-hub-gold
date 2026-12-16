import { cashInstant, cashRows, cashPages, readCashLedger } from "./cash-ledger.ts";
import {
  financialReversals,
  financialReversalsInPeriod,
  reversalDetail,
  financialRefundsInPeriod,
} from "./financial-reversals.server.ts";
import { clubDayRange } from "./cash-summary.ts";
import { cashMovements } from "./cash-sessions.ts";
import { readWalletCashEvidence } from "./cash-wallet-evidence.server.ts";
export type CashScope = { userId: string; clubId: string };
const rows = cashRows;
export async function openSession(client: any, scope: CashScope, opening: number) {
  const { data, error } = await client
    .from("cash_sessions")
    .insert({ club_id: scope.clubId, user_id: scope.userId, opening_cash_cents: opening })
    .select("id")
    .single();
  if (error || !data)
    throw new Error("No se pudo abrir la caja. Comprueba si ya tienes una abierta.");
  return { id: data.id };
}
export async function closeSession(
  client: any,
  scope: CashScope,
  id: string,
  closing: number,
  notes: string,
  now = () => new Date(),
) {
  const { data, error } = await client
    .from("cash_sessions")
    .update({
      status: "closed",
      closed_at: now().toISOString(),
      closing_cash_cents: closing,
      notes,
    })
    .eq("id", id)
    .eq("club_id", scope.clubId)
    .eq("user_id", scope.userId)
    .eq("status", "open")
    .select("id")
    .maybeSingle();
  if (error || !data) throw new Error("No se pudo cerrar la caja o ya está cerrada.");
  return { id: data.id };
}
export async function loadCash(client: any, scope: CashScope, day: string, now = () => new Date()) {
  const { data: admin, error } = await client.rpc("is_current_user_club_admin", {
    _club_id: scope.clubId,
  });
  if (error || typeof admin !== "boolean")
    throw new Error("No se pudieron verificar los permisos de caja");
  const { start, end } = clubDayRange(day);
  const own = (query: any, key: string) => (admin ? query : query.eq(key, scope.userId));
  const all = cashPages;
  const sessions = (
    await all(() =>
      own(
        client
          .from("cash_sessions")
          .select("*")
          .eq("club_id", scope.clubId)
          .lt("opened_at", end)
          .or(`closed_at.is.null,closed_at.gte.${start}`)
          .order("opened_at", { ascending: false }),
        "user_id",
      ),
    )
  ).map((s: any) => ({
    ...s,
    opened_at: new Date(cashInstant(s.opened_at)).toISOString(),
    closed_at: s.closed_at ? new Date(cashInstant(s.closed_at)).toISOString() : null,
  }));
  // Full session intervals are needed for overnight sessions; day totals are filtered separately.
  const earliest = sessions.reduce((a: any, s: any) => (s.opened_at < a ? s.opened_at : a), start);
  const latest = sessions.reduce((a: any, s: any) => {
    const until = s.closed_at ?? now().toISOString();
    return cashInstant(until) > cashInstant(a) ? until : a;
  }, end);
  const { orders, fees } = await readCashLedger(
    client,
    { ...scope, admin },
    earliest,
    latest,
    true,
  );
  const walletEvidence = await readWalletCashEvidence(client,earliest,latest);
  const ordersWithPayment = orders.map((order:any)=>({
    ...order,
    payment_method:walletEvidence.walletOrderIds.has(order.id)?"wallet":(order.payment_method??null)
  }));
  const refunds = await financialRefundsInPeriod(
    client,
    scope.clubId,
    earliest,
    latest,
    admin ? undefined : scope.userId,
  );
  for (const session of sessions) {
    session.refund_cash_cents = refunds
      .filter(
        (r: any) =>
          r.method === "cash" &&
          r.cash_session_id === session.id &&
          r.recorded_by === session.user_id,
      )
      .reduce((n: number, r: any) => n + r.cents, 0);
    // A cancellation removes revenue, but the original receipt stays in the
    // drawer until a refund is recorded, possibly in another session or method.
    const cancelled = ordersWithPayment.filter((o:any) =>
      o.status==="cancelled" && o.cash_session_id===session.id && o.created_by===session.user_id);
    session.unverified_cancelled_cash = cancelled.some((o:any) =>
      !["cash","card","transfer","wallet"].includes(o.payment_method));
    session.cancelled_cash_cents = cancelled.filter((o:any)=>o.payment_method==="cash")
      .reduce((n:number,o:any)=>{
        if (!Number.isSafeInteger(o.total_cents) || o.total_cents < 0 ||
            !Number.isSafeInteger(n+o.total_cents)) throw new Error("Importe de anulación no válido");
        return n+o.total_cents;
      },0);
  }
  const movements = cashMovements(ordersWithPayment, fees, sessions, walletEvidence.topups);
  const cancelled = orders.filter((o: any) => o.status === "cancelled");
  const [linkedReversals, dayReversals] = await Promise.all([
    financialReversals(
      client,
      scope.clubId,
      cancelled.map((o: any) => o.id),
    ),
    financialReversalsInPeriod(client, scope.clubId, start, end, admin ? undefined : scope.userId),
  ]);
  const reversals = [
    ...new Map(
      [...linkedReversals.rows, ...dayReversals.rows].map((r: any) => [r.order_id, r]),
    ).values(),
  ];
  const auditRecords = [
    ...new Set([...cancelled.map((o: any) => o.id), ...reversals.map((r: any) => r.order_id)]),
  ]
    .map((id) => {
      const original = cancelled.find((o: any) => o.id === id),
        reversal = reversals.find((r: any) => r.order_id === id);
      // A reversal today can refer to an older order outside the ledger window.
      const at = reversal?.original_at ?? original?.created_at;
      const cents = reversal?.original_cents ?? original?.total_cents;
      if (at == null || !Number.isSafeInteger(cents) || cents < 0)
        throw new Error("No se pudieron verificar los datos originales de la anulación");
      return {
        id,
        reference: `REG-${id.replaceAll("-", "").slice(-12).toUpperCase()}`,
        status: "cancelled",
        at: new Date(cashInstant(at)).toISOString(),
        cents,
        by: reversal?.original_actor ?? original?.created_by ?? null,
        operator: reversal?.original_actor_name ?? null,
        reversal: reversalDetail(reversal),
      };
    })
    .filter(
      (r) =>
        (cashInstant(r.at) >= cashInstant(start) && cashInstant(r.at) < cashInstant(end)) ||
        (r.reversal &&
          cashInstant(r.reversal.at) >= cashInstant(start) &&
          cashInstant(r.reversal.at) < cashInstant(end)),
    );
  const ids = [
    ...new Set(
      [
        scope.userId,
        ...sessions.flatMap((s: any) => [s.user_id, s.closed_by]),
        ...movements.map((m) => m.by),
        ...auditRecords.map((m) => m.by),
        ...refunds.map((r: any) => r.recorded_by),
      ].filter(Boolean),
    ),
  ];
  const profiles: any[] = [];
  for (let n = 0; n < ids.length; n += 100)
    profiles.push(
      ...(await rows(
        client
          .from("profiles")
          .select("id,full_name")
          .in("id", ids.slice(n, n + 100)),
      )),
    );
  return {
    day,
    start,
    end,
    sessions,
    movements,
    auditRecords,
    refunds: refunds.map((r: any) => ({
      id: r.id,
      at: r.recorded_at,
      by: r.recorded_by,
      cents: r.cents,
      method: r.method,
      reason: r.reason,
      session_id: r.cash_session_id,
    })),
    profiles,
    admin: !!admin,
    userId: scope.userId,
  };
}
