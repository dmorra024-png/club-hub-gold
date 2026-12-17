import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import type { AccountAccess } from "../access-context.ts";
import { configuredProject, voiceDatabaseAllowed } from "../voice/project.server.ts";

const assignment = z
  .object({
    club: z.uuid(),
    users: z.array(z.uuid()).min(1).max(1000),
    mode: z.enum(["F", "S", "local"]),
  })
  .strict();
type Bindings = Record<string, unknown>;
// Only retain the per-request assignment. Do not copy credentials into the store.
const assignments = new AsyncLocalStorage<string>();
export function withAssignments<T>(env: unknown, run: () => T) {
  const bindings = env && typeof env === "object" ? (env as Bindings) : {};
  return assignments.run(
    String(bindings.SNOOP_ADAPTIVE_CLUBS ?? process.env.SNOOP_ADAPTIVE_CLUBS ?? ""),
    run,
  );
}
export function setting(env: Bindings, key: string) {
  return String(env[key] ?? process.env[key] ?? "");
}
export function assignmentFor(club: string, env: Bindings = {}) {
  const raw = String(
    env.SNOOP_ADAPTIVE_CLUBS ?? assignments.getStore() ?? process.env.SNOOP_ADAPTIVE_CLUBS ?? "",
  );
  if (!raw) return null;
  // Bad configuration must not route a paying customer to an unmetered engine.
  const rows = z.array(assignment).max(5000).parse(JSON.parse(raw));
  const matches = rows.filter((r) => r.club.toLowerCase() === club.toLowerCase());
  if (matches.length > 1) throw Error("AI_CONFIG");
  return matches[0] ?? null;
}
export function legacyOnly(club: string, env: Bindings = {}) {
  if (assignmentFor(club, env)) throw Error("AI_ENGINE_DISABLED");
}
export function adaptiveAccess(
  env: Bindings,
  url: URL,
  access: AccountAccess,
  clubId: string,
  userId: string,
) {
  const row = assignmentFor(clubId, env);
  if (
    !row ||
    !row.users.includes(userId) ||
    access.clubId !== clubId ||
    access.status !== "active" ||
    access.role !== "admin" ||
    !access.permissions.includes("manage_products")
  )
    throw Error("AI_PERMISSION");
  if (
    url.protocol !== "https:" ||
    url.origin !== setting(env, "SNOOP_ADAPTIVE_ORIGIN") ||
    !voiceDatabaseAllowed(setting(env, "SUPABASE_URL"), configuredProject(env)) ||
    !setting(env, "SUPABASE_PUBLISHABLE_KEY")
  )
    throw Error("AI_CONFIG");
  return row.mode;
}
export function adaptiveLimits(env: Bindings) {
  // All inclusive, tax/rounding/DB/CPU/egress/monitoring. These are maximums
  // under the deployment contract. Unknown bounds cannot be replaced with averages.
  const raw = setting(env, "SNOOP_ADAPTIVE_BOUNDS");
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw Error("AI_CONFIG");
  }
  const parsed = z
    .object({
      expiresAt: z.iso.datetime(),
      turn: z.int().min(1).max(3000000),
      web: z.int().min(1).max(3000000).nullable(),
    })
    .strict()
    .safeParse(decoded);
  if (!parsed.success) throw Error("AI_CONFIG");
  const limits = parsed.data;
  const valid = Date.parse(limits.expiresAt) - Date.now();
  if (valid < 60000 || valid > 31 * 86400000) throw Error("AI_CONFIG");
  return limits;
}
