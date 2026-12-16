import test from "node:test";
import assert from "node:assert/strict";
import { dashboardCash } from "../src/lib/dashboard-cash.ts";
import { cashDaySummary, type CashMovement } from "../src/lib/cash-sessions.ts";
import { clubDayRange } from "../src/lib/cash-summary.ts";

const { start, end } = clubDayRange("2026-10-25");
function movement(
  id: string,
  cents: number,
  at: string,
  source: CashMovement["source"] = "order",
): CashMovement {
  return { id, source, cents, at, session_id: null, by: null, payment_method: "cash" };
}

test("dashboard shares Caja's net amount, deduplication and closed-open day boundaries", () => {
  const order = movement("a", 1450, start);
  const ledger = [
    order,
    movement("out", 3000, end),
    movement("a", 500, start, "fee"),
    movement("b", 2000, "2026-10-25T02:25:00+02:00", "topup"),
    movement("c", -2000, "2026-10-25T02:25:00+01:00", "topup"),
    { ...order, id: "wallet", payment_method: "wallet" },
    { ...order },
  ];
  const total = cashDaySummary(ledger, [], start, end).totalCents;
  const { points, count, receipts } = dashboardCash(ledger, start, end, total, Date.parse(end));
  assert.equal(count, 4);
  assert.deepEqual(receipts, { order: 1450, fee: 500, topup: 0 });
  assert.deepEqual(
    points.map((point) => point.cents),
    [0, 1950, 3950, 1950, 1950],
  );
  assert.equal(points[3].at - points[2].at, 3_600_000);
  assert.equal(points.at(-1)?.at, Date.parse(end) - 1);
  assert.equal(points.at(-1)?.cents, total);
});

test("dashboard rejects disagreement with Caja, invalid values and conflicting duplicate rows", () => {
  const entry = movement("topup", -185, start, "topup");
  assert.throws(() => dashboardCash([entry], start, end, 185));
  assert.throws(() => dashboardCash([{ ...entry, cents: 1.5 }], start, end, 1.5));
  assert.throws(() => dashboardCash([entry, { ...entry, cents: -184 }], start, end, -185));
  assert.equal(dashboardCash([entry], start, end, -185).receipts.topup, -185);
  assert.equal(dashboardCash([], start, end, 0).count, 0);
});
