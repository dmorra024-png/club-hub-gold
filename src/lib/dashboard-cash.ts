import { cashInstant, cashRange } from "./cash-ledger.ts";
import type { CashMovement } from "./cash-sessions.ts";
import { uniqueLedgerRows } from "./cash-summary.ts";

export type CashPoint = { at: number; cents: number };
export type CashSeries = {
  points: CashPoint[];
  receipts: Record<CashMovement["source"], number>;
  count: number;
};

/** Project the already authorized Caja ledger. Wallet purchases consume earlier
 * deposits. Reversals can reduce the balance or even make the day negative. */
export function dashboardCash(
  movements: CashMovement[],
  start: string,
  end: string,
  expectedCents: number,
  now = Date.now(),
): CashSeries {
  const { from, until } = cashRange(start, end);
  const receipts = { order: 0, fee: 0, topup: 0 };
  const points = [{ at: from, cents: 0 }];
  const ledger = uniqueLedgerRows(
    movements.map((movement) => ({ ...movement, id: movement.source + ":" + movement.id })),
  )
    .map(({ at, ...movement }) => ({ ...movement, at: cashInstant(at) }))
    .filter(
      ({ source, payment_method, at }) =>
        at >= from && at < until && !(source === "order" && payment_method === "wallet"),
    )
    .sort((a, b) => a.at - b.at);
  let balance = 0;
  for (const { source, at, cents } of ledger) {
    if (
      !Object.hasOwn(receipts, source) ||
      !Number.isSafeInteger(cents) ||
      !Number.isSafeInteger(balance + cents) ||
      !Number.isSafeInteger(receipts[source] + cents)
    ) {
      throw new Error("Movimiento de caja no válido");
    }
    balance += cents;
    receipts[source] += cents;
    if (points.length > 1 && points.at(-1)!.at === at) points.at(-1)!.cents = balance;
    else points.push({ at, cents: balance });
  }
  if (balance !== expectedCents) throw new Error("Desglose de caja incoherente");
  // Use absolute times from the server, including Madrid's 23/25-hour days.
  const last = points.at(-1)!;
  const through = Math.min(now, until - 1);
  if (through > last.at) points.push({ at: through, cents: balance });
  return { points, receipts, count: ledger.length };
}
