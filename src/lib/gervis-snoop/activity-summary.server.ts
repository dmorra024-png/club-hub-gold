import { voiceDatabaseAllowed } from "../voice/project.server.ts";
import { z } from "zod";
import type { AccountAccess } from "../access-context.ts";
import { clubDayRange } from "../cash-summary.ts";
import { activitySources } from "../club-activity.ts";
import { resolveGervisCashPeriod } from "./read-arguments.ts";

// Exactly the same sources and scope as the activity page. One metric per request
// so a collaborator never learns even the count of an inaccessible collection.
const metrics = {
  new_members: { table: "members" },
  new_products: { table: "products" },
  stock_movements: { table: "stock_movements" },
  completed_orders: { table: "orders", status: "completed" },
  cancelled_orders: { table: "orders", status: "cancelled" },
  membership_receipts: { table: "membership_receipts" },
} as const;
const metricKeys = Object.keys(metrics) as [keyof typeof metrics, ...(keyof typeof metrics)[]];
export const activityTool = {
  name: "snoop_activity_summary",
  description:
    "Count authorized club activity in an inclusive Madrid period. Use last_days (1 for today), OR from and to. Orders are counted by creation date and current status. For money always use the cash report tools. Never infer totals for other users from own counts.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["metric"],
    properties: {
      metric: { type: "string", enum: metricKeys },
      last_days: { type: "integer", minimum: 1, maximum: 366 },
      from: { type: "string", description: "First day YYYY-MM-DD" },
      to: { type: "string", description: "Last day YYYY-MM-DD" },
    },
  },
  defer_until_eot: true,
};

export async function voiceActivitySummary(
  options: {
    url: string;
    key: string;
    jwt: string;
    access: AccountAccess;
    actor: string;
    fetch?: typeof fetch;
  },
  input: unknown,
  now = new Date(),
) {
  const { metric, ...period } = z
    .object({
      metric: z.enum(metricKeys),
      from: z.string().optional(),
      to: z.string().optional(),
      last_days: z.number().optional(),
    })
    .strict()
    .parse(input);
  const { from, to } = resolveGervisCashPeriod(period, now);
  const source = metrics[metric];
  const { access, actor, key, jwt } = options;
  if (!voiceDatabaseAllowed(options.url) || !key || !jwt)
    throw Error("AUTH_CONFIG");
  if (
    !access.clubId ||
    !["admin", "collaborator"].includes(access.role ?? "") ||
    !z.string().uuid().safeParse(actor).success ||
    !activitySources(access).includes(source.table)
  )
    throw Error("AUTH_FORBIDDEN");

  const target = new URL("/rest/v1/" + source.table, options.url);
  const filters = target.searchParams;
  const timestamp = source.table === "membership_receipts" ? "recorded_at" : "created_at";
  filters.set("select", "id");
  filters.set("club_id", "eq." + access.clubId);
  filters.append(timestamp, "gte." + clubDayRange(from).start);
  filters.append(timestamp, "lt." + clubDayRange(to).end);
  if ("status" in source) filters.set("status", "eq." + source.status);
  const own =
    access.role !== "admin" &&
    (source.table === "orders" || source.table === "membership_receipts");
  if (own) filters.set(source.table === "orders" ? "created_by" : "recorded_by", "eq." + actor);
  const response = await (options.fetch ?? fetch)(target, {
    method: "HEAD",
    headers: {
      Authorization: "Bearer " + jwt,
      apikey: key,
      Prefer: "count=exact",
      "Cache-Control": "no-store",
    },
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
  });
  if (response.status === 403) throw Error("AUTH_FORBIDDEN");
  if (!response.ok) throw Error("ACTIVITY_UNAVAILABLE");
  const count = /^(?:\*|\d+-\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
  if (!count || !Number.isSafeInteger(Number(count[1]))) throw Error("ACTIVITY_UNAVAILABLE");
  return { metric, from, to, count: Number(count[1]), scope: own ? "own" : "club" };
}
