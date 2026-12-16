import test from "node:test";
import assert from "node:assert/strict";
import { cashDataset, cashBackend, actor, club, day } from "../scripts/lib/cash-totals-fixture.mjs";
import { readCashLedger, cashInstant } from "../src/lib/cash-ledger.ts";
import { loadCash } from "../src/lib/cash-sessions.server.ts";
import {
  cashMovements,
  cashDaySummary,
  sessionRevenue,
  reconcileCash,
} from "../src/lib/cash-sessions.ts";
import { clubDayRange } from "../src/lib/cash-summary.ts";
import { madridToday } from "../src/lib/member-administration.ts";
import { madridMidnight } from "../src/lib/membership-receipts.ts";
test("same reader/calculator produces identical Home and report totals without broadening staff scope", async () => {
  for (const admin of [true, false]) {
    const records = cashDataset(),
      before = structuredClone(records),
      client = cashBackend(records, { admin }),
      scope = { userId: actor, clubId: club };
    const { start, end } = clubDayRange(day);
    const home = await readCashLedger(client, { ...scope, admin }, start, end);
    const report = await loadCash(client, scope, day, () => new Date("2026-11-10T18:00:00Z"));
    const summary = cashDaySummary(cashMovements(home.orders, home.fees, []), [], start, end);
    assert.equal(summary.totalCents, admin ? 7200 : 3400);
    assert.equal(
      cashDaySummary(report.movements, report.sessions, report.start, report.end).totalCents,
      summary.totalCents,
    );
    assert.equal(
      sessionRevenue(report.sessions[0], report.movements),
      4500,
      "open session keeps its full interval, daily totals exclude yesterday",
    );
    const cacheHeaders = client.calls.filter((c) => c.header === "Cache-Control");
    assert.ok(cacheHeaders.length >= 4);
    assert.ok(cacheHeaders.every((c) => c.value === "no-cache, no-store"));
    assert.equal(client.writes, 0);
    assert.deepEqual(records, before);
  }
});
test("null/error transport and invalid or missing-zone timestamps never become a successful zero", async () => {
  for (const failure of ["null", "error"]) {
    const client = cashBackend(cashDataset(), { broken: () => failure });
    await assert.rejects(
      readCashLedger(
        client,
        { clubId: club, userId: actor, admin: false },
        ...Object.values(clubDayRange(day)),
      ),
      /cargar/,
    );
    await assert.rejects(loadCash(client, { clubId: club, userId: actor }, day), /cargar/);
  }
  assert.throws(() => cashDaySummary([], [], "bad", "bad"), /Fecha/);
  assert.throws(
    () => cashDaySummary([], [], "2026-11-11T00:00:00Z", "2026-11-10T00:00:00Z"),
    /Periodo/,
  );
  for (const raw of ["not-a-date", "2026-11-10T12:00:00", "2026-02-30T12:00:00Z"])
    assert.throws(() => cashInstant(raw), /Fecha/);
  assert.equal(
    cashInstant("2026-11-10 12:00:00.123456+00"),
    cashInstant("2026-11-10T12:00:00.123Z"),
  );
});
test("Madrid day strings and DST boundaries do not parse locale-formatted offsets or depend on handset timezone", () => {
  const Native = Intl.DateTimeFormat;
  Intl.DateTimeFormat = class extends Native {
    constructor(locale, options) {
      if (options?.timeZoneName === "longOffset")
        throw new RangeError("Older Safari offset format");
      super(locale, options);
    }
    format() {
      return "10/11/2026";
    }
  };
  try {
    assert.equal(madridToday(new Date("2026-11-09T23:30:00Z")), "2026-11-10");
    assert.equal(madridMidnight("2026-03-29"), "2026-03-28T23:00:00.000Z");
    assert.equal(madridMidnight("2026-03-30"), "2026-03-29T22:00:00.000Z");
    assert.equal(madridMidnight("2026-10-25"), "2026-10-24T22:00:00.000Z");
    assert.equal(madridMidnight("2026-10-26"), "2026-10-25T23:00:00.000Z");
  } finally {
    Intl.DateTimeFormat = Native;
  }
});
test("Home and report paginate the same ledger beyond the API row limit; a genuinely empty day is zero", async () => {
  const records = cashDataset();
  records.orders = Array.from({ length: 1005 }, (_, n) => ({
    id: `order-${String(n).padStart(5, "0")}`,
    club_id: club,
    created_by: actor,
    created_at: "2026-11-10T12:00:00Z",
    total_cents: 1,
    status: "completed",
    cash_session_id: null,
  }));
  records.membership_receipts = [];
  records.cash_sessions = [];
  const client = cashBackend(records),
    { start, end } = clubDayRange(day);
  const ledger = await readCashLedger(
    client,
    { clubId: club, userId: actor, admin: true },
    start,
    end,
  );
  const report = await loadCash(client, { clubId: club, userId: actor }, day);
  assert.equal(ledger.orders.length, 1005);
  assert.equal(
    cashDaySummary(cashMovements(ledger.orders, ledger.fees, []), [], start, end).totalCents,
    1005,
  );
  assert.equal(cashDaySummary(report.movements, [], start, end).totalCents, 1005);
  assert.equal(cashDaySummary([], [], start, end).totalCents, 0);
  assert.equal(client.writes, 0);
});

test("cancelled receipts stay in their original drawer until an actual cash refund, without inflating revenue", async () => {
  const cases = [
    ["cash", undefined, 6500],
    ["cash", "cash", 5000],
    ["cash", "card", 6500],
    ["card", "cash", 3500],
    ["card", "card", 5000],
    ["transfer", undefined, 5000],
    ["wallet", undefined, 5000],
    [null, "cash", null],
  ];
  for (const [received, returned, expected] of cases) {
    const records = cashDataset();
    const [order] = records.orders.filter((o) => o.status === "cancelled");
    records.orders = [{ ...order, payment_method: received, total_cents: 1500 }];
    records.membership_receipts = [];
    if (returned)
      records.financial_order_refunds.push({
        id: "refund",
        club_id: club,
        recorded_by: actor,
        recorded_at: "2026-11-10T11:00:00Z",
        cents: 1500,
        method: returned,
        cash_session_id: returned === "cash" ? "session-a" : null,
      });
    const report = await loadCash(
      cashBackend(records),
      { userId: actor, clubId: club },
      day,
      () => new Date("2026-11-10T18:00:00Z"),
    );
    assert.deepEqual(report.movements, []);
    assert.equal(reconcileCash(report.sessions[0], report.movements).expected, expected);
    assert.equal(
      cashDaySummary(report.movements, report.sessions, report.start, report.end).totalCents,
      0,
    );
  }
});

test("only missing receipt snapshot columns permit a legacy read and scope cannot change", async () => {
  const { start, end } = clubDayRange(day);
  for (const code of ["42501", "503", "42703", "PGRST204"]) {
    const calls = [];
    const client = {
      from(table) {
        const filters = [];
        const q = {
          select(fields) {
            calls.push({ table, fields, filters });
            return q;
          },
          eq(key, value) {
            filters.push([key, value]);
            return q;
          },
          gte(key, value) {
            filters.push([key, value]);
            return q;
          },
          lt(key, value) {
            filters.push([key, value]);
            return q;
          },
          order() {
            return q;
          },
          range() {
            return q;
          },
          then(resolve) {
            resolve(
              table !== "orders" && calls.length === 2
                ? { error: { code, message: 'column "session_captured" does not exist' } }
                : { data: [], error: null },
            );
          },
        };
        return q;
      },
    };
    const result = readCashLedger(
      client,
      { userId: actor, clubId: club, admin: false },
      start,
      end,
    );
    if (["42501", "503"].includes(code)) {
      await assert.rejects(result, /No se pudo cargar/);
      assert.equal(calls.length, 2);
    } else {
      assert.deepEqual((await result).fees, []);
      assert.equal(calls.length, 3);
      assert.deepEqual(calls[2].filters, calls[1].filters);
      assert.ok(calls[2].filters.some(([k, v]) => k === "recorded_by" && v === actor));
      assert.ok(calls[2].filters.some(([k, v]) => k === "club_id" && v === club));
    }
  }
});

test("a reversal of an older order keeps its snapshot even when its actor is unknown", async () => {
  const records = cashDataset();
  const reversal = {
    id: "rev-old",
    club_id: club,
    order_id: "order-outside-period",
    recorded_at: "2026-11-10T12:00:00Z",
    original_at: "2026-08-03T09:00:00Z",
    original_actor: null,
    original_actor_name: "Sin identificar",
    original_cents: 320,
    delta_cents: -320,
  };
  records.financial_order_reversals.push(reversal);
  const read = () =>
    loadCash(cashBackend(records, { admin: true }), { userId: actor, clubId: club }, day);
  const report = await read();
  const row = report.auditRecords.find((entry) => entry.id === reversal.order_id);
  assert.equal(row.by, null);
  assert.equal(row.operator, reversal.original_actor_name);
  assert.equal(row.at, new Date(reversal.original_at).toISOString());
  reversal.original_at = new Date(reversal.original_at);
  assert.equal(
    (await read()).auditRecords.find((entry) => entry.id === reversal.order_id).at,
    row.at,
  );
  reversal.original_at = "2026-02-30T00:00:00Z";
  await assert.rejects(read(), /Fecha contable/);
  reversal.original_at = row.at;
  assert.equal(row.cents, 320);
  reversal.original_cents = null;
  await assert.rejects(read(), /datos originales/);
});
