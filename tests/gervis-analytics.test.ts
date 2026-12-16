import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { AccountAccess } from "../src/lib/access-context.ts";
import { currentProject } from "../src/lib/voice/project.server.ts";
import { analyticsTool, runAnalytics } from "../src/lib/gervis-snoop/analytics.server.ts";
import { resolveAnalytics } from "../src/lib/gervis-snoop/analytics-tool.ts";
import { gervisReadFailure } from "../src/lib/gervis-snoop/read-arguments.ts";

const id = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const actor = id(1),
  clubId = id(2);
const access: AccountAccess = {
  status: "active",
  role: "admin",
  clubId,
  clubLogo: null,
  clubName: null,
  permissions: ["manage_members", "manage_products", "use_cash", "view_reports"],
};
const options = {
  url: "https://" + currentProject() + ".supabase.co",
  actor,
  access,
  jwt: "synthetic-jwt",
  key: "synthetic-key",
};
const day = { from: "2024-10-27", to: "2024-10-27" };
const input = { metric: "new_members", ...day };
const exact = (value: string) => new Response(null, { headers: { "content-range": value } });

test("Analytics rejects missing context, oversized, mixed, unrecognized or scope-changing inputs before I/O", async () => {
  assert.equal(analyticsTool.name, "snoop_analytics");
  assert.equal(analyticsTool.defer_until_eot, true);
  assert.equal(analyticsTool.parameters.additionalProperties, false);
  let requests = 0;
  const fetcher = async () => {
    requests++;
    return exact("*/0");
  };
  const scoped = { ...options, fetch: fetcher };
  for (const query of [
    {},
    { metric: "expenses" },
    { period: "yesterday" },
    { compare_previous: true },
    { metric: "sales", period: "previous" },
    { metric: "new_members", last_days: 367 },
    { metric: "expenses", last_days: 0 },
    { metric: "new_members", next_days: 7 },
    { metric: "expiring_memberships", next_days: 1.5 },
    { metric: "sales", from: "2024-02-29" },
    { ...input, from: "2024-02-30" },
    { ...input, from: "2024-10-28" },
    { ...input, from: "2023-10-26" },
    { ...input, period: "today" },
    { ...input, last_days: 1 },
    { ...input, metric: "orders;drop" },
    { ...input, metric: "pending_expenses", cash_only: true },
    { ...input, cash_only: true },
    { ...input, club_id: id(777) },
    { ...input, actor },
    { ...input, scope: "club" },
    { ...input, collaborator_id: id(44) },
  ])
    await assert.rejects(runAnalytics(scoped, query), z.ZodError);
  const { context } = resolveAnalytics(input);
  for (const blocked of [
    { ...access, permissions: [] },
    { ...access, status: "suspended" as const },
    { ...access, status: "expired" as const },
    { ...access, role: "super_admin" as const },
    { ...access, clubId: null },
    { ...access, clubId: "../orders" },
  ])
    await assert.rejects(
      runAnalytics({ ...scoped, access: blocked }, { compare_previous: true }, context),
      /AUTH_FORBIDDEN/,
    );
  await assert.rejects(runAnalytics({ ...scoped, actor: "foreign" }, input), /AUTH_FORBIDDEN/);
  await assert.rejects(
    runAnalytics({ ...scoped, url: options.url + ".invalid" }, input),
    /AUTH_CONFIG/,
  );
  await assert.rejects(runAnalytics({ ...scoped, jwt: "" }, input), /AUTH_CONFIG/);
  assert.equal(requests, 0);
});

test("Madrid resolves week and month comparisons on the calendar, including leap day and the new year", () => {
  const metric = "receipts",
    now = new Date("2024-01-31T23:15:00Z");
  const thisWeek = resolveAnalytics(
    { metric, period: "this_week", compare_previous: true },
    undefined,
    now,
  );
  assert.equal(thisWeek.context.from, "2024-01-29");
  assert.equal(thisWeek.context.to, "2024-02-01");
  assert.deepEqual(thisWeek.comparison, {
    from: "2024-01-22",
    to: "2024-01-25",
    basis: "week_to_date",
  });
  const previous = resolveAnalytics(
    { metric, period: "last_month", compare_previous: true },
    undefined,
    now,
  );
  assert.equal(previous.context.to, "2024-01-31");
  assert.deepEqual(previous.comparison, { from: "2023-12-01", to: "2023-12-31", basis: "month" });
  const leap = resolveAnalytics(
    { metric, period: "this_month", compare_previous: true },
    undefined,
    new Date("2024-03-31T11:00Z"),
  );
  assert.deepEqual(leap.comparison, {
    from: "2024-02-01",
    to: "2024-02-29",
    basis: "month_to_date",
  });
  const year = resolveAnalytics(
    { metric, last_days: 366, compare_previous: true },
    undefined,
    new Date("2024-12-31T12:00Z"),
  );
  assert.equal(year.context.from, "2024-01-01");
  assert.deepEqual(year.comparison, { from: "2022-12-31", to: "2023-12-31" });
});

test("An autumn DST day uses both repeated hours and the exact preceding day. Count changes round half away from zero", async () => {
  for (const delta of [-1, 1]) {
    const fetcher: typeof fetch = async (target, init) => {
      const url = new URL(String(target));
      assert.equal(init?.method, "HEAD");
      const [from, to] = url.searchParams.getAll("created_at");
      if (from === "gte.2024-10-26T22:00:00.000Z") {
        assert.equal(to, "lt.2024-10-27T23:00:00.000Z");
        return exact("0-10/" + (800 + delta));
      }
      assert.equal(from, "gte.2024-10-25T22:00:00.000Z");
      assert.equal(to, "lt.2024-10-26T22:00:00.000Z");
      return exact("0-10/800");
    };
    const { summary } = await runAnalytics(
      { ...options, fetch: fetcher },
      { ...input, compare_previous: true },
    );
    assert.deepEqual(summary.comparison, {
      from: "2024-10-26",
      to: "2024-10-26",
      count: 800,
      difference_count: delta,
      change_percent: delta * 0.13,
    });
  }
});

test("HTTP failure classification survives SDK redaction. No redirect, retry, backend text, partial comparison or invented zero", async () => {
  for (const status of [301, 401, 403, 404, 503]) {
    const expected =
      status === 401 ? "AUTH_FAILED" : status === 403 ? "AUTH_FORBIDDEN" : "ANALYTICS_UNAVAILABLE";
    for (const metric of ["new_members", "receipts", "expiring_memberships", "expenses"]) {
      let calls = 0;
      const fetcher: typeof fetch = async (input, init) => {
        calls++;
        assert.equal(new URL(String(input)).origin, options.url);
        assert.equal(init?.redirect, "manual");
        return Response.json(
          { message: "PRIVATE" },
          { status, headers: { location: "https://external.invalid" } },
        );
      };
      await assert.rejects(
        runAnalytics({ ...options, fetch: fetcher }, { metric, ...day }),
        (error: Error) => {
          assert.equal(error.message, expected);
          const reason = gervisReadFailure(error, "ANALYTICS_UNAVAILABLE");
          assert.equal(reason.reason, status === 403 ? "permission" : undefined);
          assert.doesNotMatch(JSON.stringify(reason), /PRIVATE/);
          return true;
        },
      );
      assert.equal(calls, 1);
    }
  }
  for (const value of ["", "0-10/*", "0-2/3junk", "*/9007199254740992"]) {
    await assert.rejects(
      runAnalytics(
        { ...options, fetch: async () => exact(value) },
        { metric: "renewal_receipts", ...day },
      ),
      /ANALYTICS_UNAVAILABLE/,
    );
  }
  let n = 0;
  await assert.rejects(
    runAnalytics(
      { ...options, fetch: async () => (n++ ? exact("*/unknown") : exact("*/0")) },
      { ...input, compare_previous: true },
    ),
    /ANALYTICS_UNAVAILABLE/,
  );
});

test("Expenses paginate exactly, rejecting invalid money, duplicate records or missing pages", async () => {
  for (const failure of ["none", "partial", "duplicate", "unsafe", "null", "changed"]) {
    const fetcher: typeof fetch = async (target) => {
      const fields = new URL(String(target)).searchParams;
      const first = fields.get("offset") === "0";
      assert.equal(fields.get("select"), "id,amount_cents");
      const rows = first
        ? [{ id: id(1), amount_cents: 1250 }]
        : failure === "partial"
          ? []
          : [
              {
                id: failure === "duplicate" ? id(1) : id(2),
                amount_cents:
                  failure === "null" ? null : failure === "unsafe" ? Number.MAX_SAFE_INTEGER : 1,
              },
            ];
      const range = first ? "0-0/2" : failure === "changed" ? "1-1/3" : "1-1/2";
      return Response.json(rows, { headers: { "content-range": range } });
    };
    const promise = runAnalytics({ ...options, fetch: fetcher }, { metric: "expenses", ...day });
    if (failure === "none") assert.equal((await promise).summary.euros, "12.51");
    else await assert.rejects(promise, /ANALYTICS_UNAVAILABLE/);
  }
});

test("Only own authenticated wallet evidence can affect receipts. Sales, fees and cash remain separate", async (t) => {
  const saved = process.env.SNOOP_WALLET_OPERATIONS_ENABLED;
  process.env.SNOOP_WALLET_OPERATIONS_ENABLED = "true";
  t.after(() => {
    if (saved === undefined) delete process.env.SNOOP_WALLET_OPERATIONS_ENABLED;
    else process.env.SNOOP_WALLET_OPERATIONS_ENABLED = saved;
  });
  const at = "2024-10-27T12:00:00Z";
  const topup = {
    id: id(10),
    memberId: id(11),
    actorId: actor,
    kind: "topup",
    amountCents: 2000,
    at,
    paymentMethod: "cash",
    cashSessionId: id(14),
    voided: false,
  };
  let fail = false;
  const fetcher: typeof fetch = async (input, init) => {
    const target = new URL(String(input));
    const fields = target.searchParams;
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer " + options.jwt);
    if (target.pathname.endsWith("/socio_wallet_cash_evidence")) {
      assert.equal(init?.method, "POST");
      if (fail) return Response.json({ error: "PRIVATE" }, { status: 500 });
      return Response.json({
        walletOrders: [{ orderId: id(4), amountCents: 700, paymentMethod: "wallet" }],
        topups: [topup, { ...topup, id: id(15), amountCents: 5000, actorId: id(16) }],
      });
    }
    assert.equal(fields.get("club_id"), "eq." + clubId);
    if (target.pathname.endsWith("/orders")) {
      assert.equal(fields.get("created_by"), "eq." + actor);
      return Response.json([
        {
          id: id(4),
          created_by: actor,
          total_cents: 700,
          status: "completed",
          created_at: at,
          payment_method: null,
        },
      ]);
    }
    assert.equal(fields.get("recorded_by"), "eq." + actor);
    return Response.json([
      {
        id: id(6),
        recorded_at: at,
        amount_cents: 525,
        recorded_by: actor,
        payment_method: "transfer",
      },
    ]);
  };
  const scoped = {
    ...options,
    access: { ...access, role: "collaborator" as const },
    fetch: fetcher,
  };
  const result = await runAnalytics(scoped, { metric: "receipts", ...day });
  assert.equal(result.summary.scope, "own");
  assert.equal(result.summary.euros, "25.25");
  assert.equal(
    (await runAnalytics(scoped, { cash_only: true }, result.context)).summary.euros,
    "20.00",
  );
  assert.equal(
    (await runAnalytics(scoped, { metric: "sales" }, result.context)).summary.euros,
    "7.00",
  );
  assert.equal(
    (await runAnalytics(scoped, { metric: "membership_fees" }, result.context)).summary.euros,
    "5.25",
  );
  fail = true;
  await assert.rejects(
    runAnalytics(scoped, { cash_only: true }, result.context),
    /ANALYTICS_UNAVAILABLE/,
  );
});
