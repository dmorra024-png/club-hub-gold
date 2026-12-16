import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { AccountAccess } from "../access-context.ts";
import { readCashLedger } from "../cash-ledger.ts";
import { cashDaySummary, cashMovements } from "../cash-sessions.ts";
import { clubDayRange } from "../cash-summary.ts";
import { readWalletCashEvidence } from "../cash-wallet-evidence.server.ts";
import { readReportPages } from "../report-pages.ts";
import { voiceDatabaseAllowed } from "../voice/project.server.ts";
import { voiceActivitySummary } from "./activity-summary.server.ts";
import { resolveAnalytics, type AnalyticsContext } from "./analytics-tool.ts";
import { gervisSpokenRead } from "./read-presentation.ts";

export { analyticsTool, type AnalyticsContext } from "./analytics-tool.ts";

type Options = {
  url: string;
  key: string;
  jwt: string;
  actor: string;
  access: AccountAccess;
  fetch?: typeof fetch;
};
type Period = Pick<AnalyticsContext, "from" | "to">;

const measurements = {
  receipts: "recorded_receipts_excluding_wallet_spending",
  sales: "completed_order_value_including_wallet",
  membership_fees: "membership_fee_amount",
  expenses: "paid_expenses_excluding_cancellations",
  pending_expenses: "unpaid_expenses_excluding_cancellations",
  new_members: "member_records_created",
  new_products: "product_records_created",
  stock_movements: "stock_movement_count",
  expiring_memberships: "current_member_expiry_dates",
  renewal_receipts: "receipts_labelled_renewal_only",
  completed_orders: "orders_created_now_completed",
  cancelled_orders: "orders_created_now_cancelled",
  membership_receipts: "fee_receipt_count",
} satisfies Record<AnalyticsContext["metric"], string>;

// The gateway re-verifies actor and club before every turn. Recheck the permission
// for this metric, including on follow-ups, then use that user's JWT under RLS.
function authorize({ url, key, jwt, actor, access }: Options, metric: AnalyticsContext["metric"]) {
  if (!voiceDatabaseAllowed(url) || !key || !jwt) throw Error("AUTH_CONFIG");
  if (
    access.status !== "active" ||
    !access.clubId ||
    !z.uuid().safeParse(access.clubId).success ||
    !z.uuid().safeParse(actor).success ||
    !["admin", "collaborator"].includes(access.role ?? "")
  )
    throw Error("AUTH_FORBIDDEN");
  const admin = access.role === "admin";
  const member = metric === "new_members" || metric === "expiring_memberships";
  const inventory = metric === "new_products" || metric === "stock_movements";
  const expense = metric === "expenses" || metric === "pending_expenses";
  const money = expense || ["sales", "receipts", "membership_fees"].includes(metric);
  const cash = access.permissions.includes("use_cash");
  const reports = access.permissions.includes("view_reports");
  let allowed = cash || reports;
  if (member) allowed = access.permissions.includes("manage_members");
  else if (inventory) allowed = access.permissions.includes("manage_products");
  else if (expense) allowed = admin;
  else if (money) allowed = cash && reports;
  if (!allowed) throw Error("AUTH_FORBIDDEN");
  return {
    clubId: access.clubId,
    userId: actor,
    admin,
    money,
    scope: admin || member || inventory ? "club" : "own",
  };
}

type Scope = ReturnType<typeof authorize>;

function clientFor({ url, key, jwt, fetch: fetcher }: Options) {
  return createClient(url, key, {
    db: { retry: false },
    global: { headers: { Authorization: "Bearer " + jwt }, fetch: fetcher },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

type Client = ReturnType<typeof clientFor>;

// Finance's independent expense ledger uses Spanish method codes and DATE,
// not Caja timestamps. Pending and cancelled records never inflate paid totals.
async function expenses(
  client: Client,
  clubId: string,
  context: AnalyticsContext,
  { from, to }: Period,
) {
  const rows = await readReportPages<{ id: string; amount_cents: number }>(async (first, last) => {
    let q = client
      .from("snoop_expenses")
      .select("id,amount_cents", { count: "exact" })
      .eq("club_id", clubId)
      .is("cancelled_at", null)
      .gte("occurred_on", from)
      .lte("occurred_on", to);
    if (context.metric === "pending_expenses") q = q.eq("payment_method", "pendiente");
    else if (context.cash_only) q = q.eq("payment_method", "efectivo");
    else q = q.neq("payment_method", "pendiente");
    const page = await q.order("id").range(first, last);
    if (page.count == null) throw Error("ANALYTICS_UNAVAILABLE");
    return page;
  });
  return rows.reduce((total, row) => {
    if (
      !Number.isSafeInteger(row.amount_cents) ||
      row.amount_cents <= 0 ||
      !Number.isSafeInteger(row.amount_cents + total)
    )
      throw Error("ANALYTICS_UNAVAILABLE");
    return total + row.amount_cents;
  }, 0);
}

async function accounting(
  client: Client,
  scope: Scope,
  context: AnalyticsContext,
  { from, to }: Period,
) {
  const start = clubDayRange(from).start,
    end = clubDayRange(to).end;
  const { orders, fees } = await readCashLedger(client, scope, start, end);
  const evidence = await readWalletCashEvidence(client, start, end);
  const verified = orders.map((o) =>
    evidence.walletOrderIds.has(o.id) ? { ...o, payment_method: "wallet" } : o,
  );
  const topups = evidence.topups.filter((t) => scope.admin || t.actorId === scope.userId);
  const movements = cashMovements(verified, fees, [], topups);
  const { metric, cash_only } = context;
  const selected = movements.filter(
    (m) =>
      metric === "receipts" ||
      (metric === "sales" && m.source === "order") ||
      (metric === "membership_fees" && m.source === "fee"),
  );
  const summary = cashDaySummary(selected, [], start, end);
  if (cash_only) return summary.cashCents;
  return metric === "sales"
    ? summary.orderCents
    : metric === "membership_fees"
      ? summary.feeCents
      : summary.totalCents;
}

async function readValue(
  options: Options,
  client: Client,
  scope: Scope,
  context: AnalyticsContext,
  { from, to }: Period,
) {
  const { metric } = context;
  switch (metric) {
    case "expenses":
    case "pending_expenses":
      return expenses(client, scope.clubId, context, { from, to });
    case "sales":
    case "membership_fees":
    case "receipts":
      return accounting(client, scope, context, { from, to });
    case "expiring_memberships":
    case "renewal_receipts": {
      const expiry = metric === "expiring_memberships";
      const table = expiry ? "members" : "membership_receipts";
      const q = client
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("club_id", scope.clubId);
      if (expiry) q.gte("expires_at", from).lte("expires_at", to);
      else {
        // save_membership_with_receipt only emits this label for a paid
        // renewal. Free renewals cannot be inferred from mutable member rows.
        q.like("description", "Renovación: %")
          .gte("recorded_at", clubDayRange(from).start)
          .lt("recorded_at", clubDayRange(to).end);
        if (!scope.admin) q.eq("recorded_by", scope.userId);
      }
      const { count, error } = await q;
      if (error || count === null || !Number.isSafeInteger(count) || count < 0)
        throw Error("ANALYTICS_UNAVAILABLE");
      return count;
    }
    default:
      return (await voiceActivitySummary(options, { metric, from, to })).count;
  }
}

function euros(cents: number) {
  return (gervisSpokenRead({ cents }) as { euros: string }).euros;
}

// Round once, to hundredths of a percent. Keep exact half points out of
// floating point arithmetic so positive and negative changes round equally.
function percentage(delta: number, prior: number) {
  const scale = BigInt(prior);
  const hundredths = (BigInt(Math.abs(delta)) * 10000n + scale / 2n) / scale;
  if (hundredths > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(delta < 0 ? -hundredths : hundredths) / 100;
}

function compare(period: Period, current: number, prior: number, money: boolean) {
  const delta = current - prior;
  if (!Number.isSafeInteger(delta)) throw Error("ANALYTICS_UNAVAILABLE");
  // A zero or negative baseline has no meaningful growth rate.
  const change_percent = prior <= 0 ? null : percentage(delta, prior);
  return {
    from: period.from,
    to: period.to,
    change_percent,
    ...(money
      ? { euros: euros(prior), difference_euros: euros(delta) }
      : { count: prior, difference_count: delta }),
  };
}

export async function runAnalytics(
  options: Options,
  args: unknown,
  previous?: AnalyticsContext,
): Promise<{ context: AnalyticsContext; summary: Record<string, unknown> }> {
  const { context, comparison } = resolveAnalytics(args, previous);
  const { metric, from, to, cash_only } = context;
  const authorized = authorize(options, metric);
  const deadline = AbortSignal.timeout(6000);
  let failure = "ANALYTICS_UNAVAILABLE";
  const bounded: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cache-Control", "no-store");
    const response = await (options.fetch ?? fetch)(input, {
      ...init,
      headers,
      redirect: "manual",
      signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
    });
    // Preserve status through ledger helpers that intentionally redact DB errors.
    if (response.status === 403) failure = "AUTH_FORBIDDEN";
    if (response.status === 401) failure = "AUTH_FAILED";
    // PostgREST's client can convert a missing endpoint into an empty array
    // and uses parseInt for counts. Require an actual, complete count instead.
    if (!response.ok && response.status !== 400) throw Error(failure);
    if (
      response.ok &&
      headers.get("Prefer")?.includes("count=exact") &&
      !/^(?:\*|\d+-\d+)\/\d+$/.test(response.headers.get("content-range") ?? "")
    )
      throw Error("ANALYTICS_UNAVAILABLE");
    return response;
  };
  const scoped = { ...options, fetch: bounded };
  try {
    const client = clientFor(scoped);
    const read = (period: Period) => readValue(scoped, client, authorized, context, period);
    const [current, prior] = await Promise.all([
      read(context),
      comparison ? read(comparison) : undefined,
    ]);
    const summary = {
      metric,
      measurement:
        cash_only && metric === "sales" ? "completed_orders_paid_in_cash" : measurements[metric],
      from,
      to,
      scope: authorized.scope,
      ...(authorized.money ? { euros: euros(current), cash_only } : { count: current }),
      ...(comparison && prior !== undefined
        ? { comparison: compare(comparison, current, prior, authorized.money) }
        : {}),
    };
    return { context, summary };
  } catch {
    throw Error(failure);
  }
}
