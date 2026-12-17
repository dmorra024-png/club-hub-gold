// This module is used only after the server verifies the JWT, club and tool permissions.
// The rate card and maximum are computed by the provider adapter, never by the client.
import { z } from "zod";

export type BudgetMode = "F" | "S" | "local";
export type BudgetClient =
  | Pick<typeof import("../../integrations/supabase/client.server").supabaseAdmin, "rpc">
  | {
      rpc(
        name: string,
        args: Record<string, unknown>,
      ): PromiseLike<{
        data: unknown;
        error: unknown;
      }>;
    };

const id = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const kind = z.enum([
  "stt",
  "tts",
  "luna",
  "terra",
  "web",
  "embedding",
  "worker",
  "memory",
  "llm",
  "search",
  "asr",
  "db",
  "llm_fast",
  "llm_complex",
  "legacy",
  "translation",
]);
const quote = z.object({
  requestId: id,
  clubId: id,
  userId: id,
  kind,
  maximum: z.number().int().min(1).max(3_000_000),
  restricted: z.boolean(),
});
const counter = z.number().int().nonnegative().safe().optional();
const settlement = z.object({
  requestId: id,
  clubId: id,
  actual: z.number().int().nonnegative().safe().nullable(),
  usage: z
    .object({
      inputTokens: counter,
      cachedTokens: counter,
      cacheWriteTokens: counter,
      outputTokens: counter,
      reasoningTokens: counter,
      durationMs: counter,
      billedMs: counter,
      characters: counter,
      requests: counter,
      bytes: counter,
      cpuMs: counter,
      status: counter,
      retries: counter,
    })
    .strict(),
});

// RPC signatures only exist after the isolated migration. Do not edit the generated
// production database types. Restrict the adapter to these service-role functions.
type MeterRpc = (
  name: "snoop_ai_mode" | "snoop_ai_reserve" | "snoop_ai_settle",
  body: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

async function meter(
  client: BudgetClient,
  name: Parameters<MeterRpc>[0],
  args: Record<string, unknown>,
) {
  try {
    const result = await (client.rpc as MeterRpc)(name, args);
    if (result.error === null) return result.data;
  } catch {
    // Network failure can mean a committed transaction with a lost response.
    // Never auto-replay a reservation or assume a refund.
  }
  return null;
}

/** Routing hint only, no spending authority. */
export async function readMode(clubId: string, client: BudgetClient): Promise<BudgetMode> {
  const club = id.safeParse(clubId);
  if (!club.success) return "local";
  const mode = await meter(client, "snoop_ai_mode", { p_club: club.data });
  return mode === "F" || mode === "S" ? mode : "local";
}

export type CostQuote = z.input<typeof quote>;
export type CostReceipt = z.input<typeof settlement>;

/** One server-generated UUID per externally billable attempt, including explicit retries. */
export async function reserveCost(
  input: CostQuote,
  client: BudgetClient,
): Promise<{ mode: BudgetMode; allowed: boolean }> {
  const local = { mode: "local", allowed: false } as const;
  const parsed = quote.safeParse(input);
  if (!parsed.success) return local;
  const { requestId, clubId, userId, kind, maximum, restricted } = parsed.data;
  const reply = await meter(client, "snoop_ai_reserve", {
    p_club: clubId,
    p_actor: userId,
    p_id: requestId,
    p_kind: kind,
    p_max: maximum,
    p_restricted: restricted,
  });
  const result = z
    .object({
      allowed: z.boolean(),
      mode: z.enum(["F", "S"]),
      requestId: id.optional(),
      maximum: z.number().int().optional(),
    })
    .safeParse(reply);
  if (!result.success) return local;
  const grant = result.data;
  if (!grant.allowed) return grant.mode === "S" ? { mode: "S", allowed: false } : local;
  if (
    grant.requestId !== requestId ||
    grant.maximum !== maximum ||
    (grant.mode === "S" && restricted)
  )
    return local;
  return { mode: grant.mode, allowed: true };
}

/** Unknown actuals retain the full hold. A later verified receipt may reconcile once. */
export async function settleCost(input: CostReceipt, client: BudgetClient): Promise<boolean> {
  const value = settlement.safeParse(input);
  if (!value.success) return false;
  const { requestId, clubId, actual, usage } = value.data;
  return (
    (await meter(client, "snoop_ai_settle", {
      p_club: clubId,
      p_id: requestId,
      p_actual: actual,
      p_usage: usage,
    })) === true
  );
}
