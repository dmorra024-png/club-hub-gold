import { z } from "zod";
import { calendarDate, madridToday } from "../member-administration.ts";

export const metrics = [
  "receipts",
  "sales",
  "membership_fees",
  "expenses",
  "pending_expenses",
  "new_members",
  "new_products",
  "stock_movements",
  "expiring_memberships",
  "renewal_receipts",
  "completed_orders",
  "cancelled_orders",
  "membership_receipts",
] as const;
const periods = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "next_week",
  "next_month",
  "previous",
] as const;

export const analyticsTool = {
  name: "snoop_analytics",
  description:
    "Read one authorized aggregate for an inclusive Madrid period. Specify metric and one period, last_days, next_days or from/to pair. On follow-ups send only changes. 'And yesterday?' uses period yesterday. 'Compare' uses compare_previous true. State dates and scope. Amounts already in euros. Never infer a percent if null.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: [],
    properties: {
      metric: {
        type: "string",
        enum: [...metrics],
        description:
          "receipts = Caja collections, sales = completed order value including wallet, membership_fees = fee amount. expenses = paid, pending_expenses = unpaid. Other metrics count records. renewal_receipts counts only receipts labelled renewal, never all renewals. expiring_memberships uses current expiry dates.",
      },
      period: {
        type: "string",
        enum: [...periods],
        description:
          "Weeks start Monday. This week/month runs through today, or the full period for expiry dates. previous shifts the last query back one period.",
      },
      last_days: {
        type: "integer",
        minimum: 1,
        maximum: 366,
        description: "Calendar days ending today",
      },
      next_days: {
        type: "integer",
        minimum: 1,
        maximum: 366,
        description: "Expiry dates only. Includes today.",
      },
      from: { type: "string", description: "First day YYYY-MM-DD" },
      to: { type: "string", description: "Last day YYYY-MM-DD" },
      cash_only: {
        type: "boolean",
        description:
          "Only confirmed cash payments, available for monetary metrics except pending_expenses.",
      },
      compare_previous: {
        type: "boolean",
        description: "Add prior period, signed difference and percentage change.",
      },
    },
  },
  defer_until_eot: true,
};

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => calendarDate(v) === v);
const days = z.number().int().min(1).max(366);
const query = z
  .object({
    metric: z.enum(metrics).optional(),
    period: z.enum(periods).optional(),
    from: day.optional(),
    to: day.optional(),
    last_days: days.optional(),
    next_days: days.optional(),
    cash_only: z.boolean().optional(),
    compare_previous: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) =>
      Object.keys(v).length > 0 &&
      (v.from === undefined) === (v.to === undefined) &&
      [v.period, v.from, v.last_days, v.next_days].filter((x) => x !== undefined).length <= 1,
  );

const dayMs = 86400000;
const range = z
  .object({
    from: day,
    to: day,
    basis: z.enum(["month", "month_to_date", "week_to_date"]).optional(),
  })
  .refine((v) => v.to >= v.from && Date.parse(v.to) - Date.parse(v.from) < 366 * dayMs);
type Range = z.infer<typeof range>;

/** Only filters persist between turns. Never cache returned amounts, identities or permissions. */
export type AnalyticsContext = Range & {
  metric: (typeof metrics)[number];
  cash_only: boolean;
  compare_previous: boolean;
};

function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}

function month(date: string, offset: number): Range {
  const d = new Date(date);
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset + 1, 0));
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
    basis: "month",
  };
}

function preceding({ from, to, basis }: Range): Range {
  const length = (Date.parse(to) - Date.parse(from)) / dayMs + 1;
  if (basis === "month") return month(from, -1);
  if (basis === "month_to_date") {
    const prior = month(from, -1);
    const through = shift(prior.from, length - 1);
    return { from: prior.from, to: through < prior.to ? through : prior.to, basis };
  }
  if (basis === "week_to_date") return { from: shift(from, -7), to: shift(to, -7), basis };
  return { from: shift(from, -length), to: shift(from, -1) };
}

function selectPeriod(
  q: z.infer<typeof query>,
  previous: AnalyticsContext | undefined,
  today: string,
  expiry: boolean,
) {
  if (q.last_days) return { from: shift(today, 1 - q.last_days), to: today };
  if (q.next_days) return { from: today, to: shift(today, q.next_days - 1) };
  if (q.from) return { from: q.from, to: q.to };
  const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
  switch (q.period) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: shift(today, -1), to: shift(today, -1) };
    case "this_week":
      return expiry
        ? { from: monday, to: shift(monday, 6) }
        : { from: monday, to: today, basis: "week_to_date" };
    case "last_week":
      return { from: shift(monday, -7), to: shift(monday, -1) };
    case "next_week":
      return { from: shift(monday, 7), to: shift(monday, 13) };
    case "this_month":
      return expiry
        ? month(today, 0)
        : { from: month(today, 0).from, to: today, basis: "month_to_date" };
    case "last_month":
      return month(today, -1);
    case "next_month":
      return month(today, 1);
    case "previous":
      return previous && preceding(range.parse(previous));
    default:
      return previous;
  }
}

export function resolveAnalytics(args: unknown, previous?: AnalyticsContext, now = new Date()) {
  const q = query.parse(args);
  const metric = z.enum(metrics).parse(q.metric ?? previous?.metric);
  const today = madridToday(now);
  const expiry = metric === "expiring_memberships";
  const dates = range.parse(selectPeriod(q, previous, today, expiry));
  const inherited = q.metric === undefined ? previous : undefined;
  const cash_only = q.cash_only ?? inherited?.cash_only ?? false;
  const compare_previous =
    q.compare_previous ??
    (q.period === "previous" ? false : (inherited?.compare_previous ?? false));
  const context: AnalyticsContext = { metric, ...dates, cash_only, compare_previous };
  if (!expiry && (dates.to > today || q.next_days !== undefined))
    throw new z.ZodError([
      { code: "custom", path: ["to"], message: "Future dates require an expiry query" },
    ]);
  if (cash_only && !["receipts", "sales", "membership_fees", "expenses"].includes(metric))
    throw new z.ZodError([
      { code: "custom", path: ["cash_only"], message: "Unsupported payment filter" },
    ]);
  const comparison = compare_previous ? range.parse(preceding(dates)) : undefined;
  return { context, comparison };
}
