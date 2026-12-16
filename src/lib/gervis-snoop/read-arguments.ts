import { z } from "zod";
import { madridToday } from "../member-administration.ts";
import { VoiceCashDay, VoiceCashPeriod } from "../voice/cash-read.server.ts";

/** Resolve relative dates once using inclusive Madrid calendar days. */
const Period = z.object({
  from: VoiceCashDay.shape.day.optional(), to: VoiceCashDay.shape.day.optional(),
  last_days: z.number().int().min(1).max(366).optional(),
  collaborator: z.string().min(1).max(100).optional(),
}).strict().refine(v=>v.last_days !== undefined ? v.from === undefined && v.to === undefined :
  v.from !== undefined && v.to !== undefined);
export function resolveGervisCashPeriod(raw: unknown, now = new Date()) {
  const p = Period.parse(raw);
  const to = p.to ?? madridToday(now);
  const from = p.from ?? new Date(Date.parse(to+"T00:00:00Z")-(p.last_days!-1)*86400000).toISOString().slice(0,10);
  VoiceCashPeriod.parse({from,to});
  return {from,to,collaborator:p.collaborator};
}
export function resolveGervisCashOpenerDay(raw: unknown, now = new Date()) {
  const parsed = z.object({day:VoiceCashDay.shape.day.optional()}).strict().parse(raw);
  return parsed.day ?? madridToday(now);
}

/** Read failures disclose field names/codes, never arguments or upstream messages. */
export function gervisReadFailure(error: unknown, fallback: string) {
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    const allowed = new Set(["from", "to", "last_days", "collaborator", "day", "kind", "query", "name", "page", "metric", "reference"]);
    const fields = error instanceof z.ZodError ? error.issues.slice(0, 8).map(issue => ({
      field: issue.path.filter(p => typeof p === "string" && allowed.has(p)).join(".") || "arguments",
      code: issue.code,
    })) : [{ field: "arguments", code: "invalid_json" }];
    return { ok: false, persisted: false, code: "SNOOP_READ_ARGUMENTS_INVALID", reason: "format", fields };
  }
  if (error instanceof Error && error.message === "VOICE_REFERENCE_NOT_FOUND")
    return {ok:false, persisted:false, code:error.message, reason:"not_found"};
  return { ok: false, persisted: false, code: fallback,
    ...(error instanceof Error && ["AUTH_FORBIDDEN", "VOICE_READ_FORBIDDEN"].includes(error.message) ? { reason: "permission" } : {}) };
}
