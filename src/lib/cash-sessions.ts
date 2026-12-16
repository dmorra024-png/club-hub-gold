import { cashInstant, cashRange } from "./cash-ledger.ts";
import { cashAmounts, uniqueLedgerRows } from "./cash-summary.ts";
export type CashSession = {
  id: string;
  user_id: string;
  opened_at: string;
  closed_at: string | null;
  closed_by?: string | null;
  opening_cash_cents: number;
  closing_cash_cents: number | null;
  status: string;
  notes?: string | null;
  refund_cash_cents?: number;
  cancelled_cash_cents?: number;
  unverified_cancelled_cash?: boolean;
};
export type CashMovement = {
  id: string;
  source: "order" | "fee" | "topup";
  at: string;
  by: string | null;
  cents: number;
  session_id: string | null;
  payment_method: string | null;
};
export function cashMovements(orders: any[], fees: any[], sessions: CashSession[], topups: any[] = []): CashMovement[] {
  const completed = orders.filter((o) => o.status === "completed");
  const amounts = cashAmounts(completed, fees);
  void amounts;
  return [
    ...uniqueLedgerRows(completed).map((o: any) => ({
      id: o.id,
      source: "order" as const,
      at: o.created_at,
      by: o.created_by ?? null,
      cents: o.total_cents,
      session_id: o.cash_session_id ?? null,
      payment_method: o.payment_method ?? null,
    })),
    ...uniqueLedgerRows(topups).map((t: any) => ({
      id: t.id,
      source: "topup" as const,
      at: t.at,
      by: t.actorId,
      cents: t.amountCents,
      session_id: t.cashSessionId,
      payment_method: t.paymentMethod ?? "cash",
    })),
    ...uniqueLedgerRows(fees).map((r: any) => {
      const at = cashInstant(r.recorded_at);
      // New receipts carry a locked snapshot, including explicit collection
      // outside a session. Only legacy receipts need time-based attribution.
      const matches = r.session_captured === true ? [] : sessions.filter(
        (s) =>
          s.user_id === r.recorded_by &&
          cashInstant(s.opened_at) <= at &&
          (!s.closed_at || at < cashInstant(s.closed_at)),
      );
      return {
        id: r.id,
        source: "fee" as const,
        at: r.recorded_at,
        by: r.recorded_by ?? null,
        cents: r.amount_cents,
        session_id: r.session_captured === true
          ? r.cash_session_id ?? null
          : matches.length === 1 ? matches[0].id : null,
        payment_method: r.payment_method ?? null,
      };
    }),
  ].sort((a, b) => cashInstant(b.at) - cashInstant(a.at));
}
export function sessionRevenue(session: CashSession, movements: CashMovement[]) {
  return movements
    .filter((m) => m.session_id === session.id && m.by === session.user_id && m.payment_method !== "wallet")
    .reduce((sum, m) => sum + m.cents, 0);
}
export function dayRevenue(movements: CashMovement[], start: string, end: string) {
  return cashDaySummary(movements, [], start, end).totalCents;
}

export function inCashDay(m: CashMovement, start: string, end: string) {
  const at = cashInstant(m.at),
    { from, until } = cashRange(start, end);
  return at >= from && at < until;
}

/** Unknown payment methods never become assumed cash. Opening floats are balances, not revenue. */
export function reconcileCash(session: CashSession, movements: CashMovement[]) {
  const entries = movements.filter((m) => m.session_id === session.id && m.by === session.user_id);
  const cash = entries.filter((m) => m.payment_method === "cash").reduce((n, m) => n + m.cents, 0);
  const unknown =
    !!session.unverified_cancelled_cash ||
    entries.some((m) => !["cash", "card", "transfer", "wallet"].includes(m.payment_method ?? ""));
  const expected = unknown
    ? null
    : session.opening_cash_cents + cash + (session.cancelled_cash_cents ?? 0) - (session.refund_cash_cents ?? 0);
  return {
    cash,
    expected,
    difference:
      expected !== null && session.status === "closed" && session.closing_cash_cents !== null
        ? session.closing_cash_cents - expected
        : null,
  };
}

/** Count closing observations on their closing date, not on every day an overnight session overlaps. */
export function countedCashOnDay(sessions: CashSession[], start: string, end: string) {
  return sessions
    .filter(
      (s) =>
        s.status === "closed" &&
        s.closed_at !== null &&
        cashInstant(s.closed_at) >= cashInstant(start) &&
        cashInstant(s.closed_at) < cashInstant(end) &&
        s.closing_cash_cents !== null,
    )
    .reduce((total, s) => total + s.closing_cash_cents!, 0);
}

/** Daily receipts and drawer observations are different measurements, never added together. */
export function cashDaySummary(
  movements: CashMovement[],
  sessions: CashSession[],
  start: string,
  end: string,
) {
  cashRange(start, end);
  const ledger = uniqueLedgerRows(movements.map((m) => ({ ...m, id: `${m.source}:${m.id}` })));
  const day = ledger.filter((m) => inCashDay(m, start, end));
  const amounts = cashAmounts(
    day.filter((m) => m.source === "order").map((m) => ({ id: m.id, total_cents: m.cents })),
    day.filter((m) => m.source === "fee").map((m) => ({ id: m.id, amount_cents: m.cents })),
  );
  const sum = (values: number[]) =>
    values.reduce((total, value) => {
      if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value))
        throw new Error("Importe contable no válido");
      return total + value;
    }, 0);
  const topupCents = sum(day.filter((m) => m.source === "topup").map((m) => m.cents));
  const walletPaidCents = sum(day.filter((m) => m.source === "order" && m.payment_method === "wallet").map((m) => m.cents));
  const closed = uniqueLedgerRows(sessions).filter(
    (s) =>
      s.status === "closed" &&
      s.closed_at &&
      cashInstant(s.closed_at) >= cashInstant(start) &&
      cashInstant(s.closed_at) < cashInstant(end),
  );
  const balances = closed.map((s) => reconcileCash(s, ledger));
  const complete = closed.every(
    (s, i) => s.closing_cash_cents !== null && balances[i].difference !== null,
  );
  return {
    ...amounts,
    topupCents,
    walletPaidCents,
    totalCents: sum([amounts.totalCents, topupCents, -walletPaidCents]),
    cashCents: sum(day.filter((m) => m.payment_method === "cash").map((m) => m.cents)),
    unidentifiedCents: sum(
      day
        .filter((m) => !["cash", "card", "transfer", "wallet"].includes(m.payment_method ?? ""))
        .map((m) => m.cents),
    ),
    outsideSessionCents: sum(day.filter((m) => !m.session_id && m.payment_method !== "wallet").map((m) => m.cents)),
    countedCents: sum(
      closed.filter((s) => s.closing_cash_cents !== null).map((s) => s.closing_cash_cents!),
    ),
    expectedAtClosures: complete ? sum(balances.map((b) => b.expected!)) : null,
    differenceAtClosures: complete ? sum(balances.map((b) => b.difference!)) : null,
    closedSessions: closed.length,
  };
}
