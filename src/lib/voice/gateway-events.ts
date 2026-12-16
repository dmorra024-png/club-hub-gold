import { orderRequest } from "./order-draft.ts";
import { metrics } from "../gervis-snoop/analytics-tool.ts";
import { workspaceRequest, speechLocale } from "../gervis-snoop/session-tools.ts";
import { z } from "zod";
import { ConversationProposal } from "../snoop-conversation.ts";
import { ServerAudioHealth } from "./audio-health.ts";

// Desktop, WebKit and the embedded browser use the same receive boundary.
// Do not display a success, open a form or offer a confirmation for malformed
// server events. The server independently checks every submitted action.
const id = z.string().guid();
const record = z.record(z.string(), z.unknown());
const gervis = z.boolean().optional();
const turn = z.number().int().nonnegative().optional();
const metric = z.enum([
  "new_members",
  "new_products",
  "stock_movements",
  "completed_orders",
  "cancelled_orders",
  "membership_receipts",
]);
const count = z.number().int().nonnegative();
const summary = z.object({
  cents: z.number().int(),
  scope: z.enum(["club", "own", "selected_collaborator"]),
  from: z.string().optional(),
  to: z.string().optional(),
  day: z.string().optional(),
});
const proposal = z.object({
  ok: z.boolean(),
  proposal: ConversationProposal.optional(),
  reason: z.string().optional(),
  fields: z.array(z.object({ field: z.string(), code: z.string() })).optional(),
});
const analyticsDay = z.string().date();
const analyticsSummary = z
  .object({
    metric: z.enum(metrics),
    from: analyticsDay,
    to: analyticsDay,
    scope: z.enum(["club", "own"]),
    cash_only: z.boolean().optional(),
    count: count.optional(),
    euros: z
      .string()
      .regex(/^-?\d{1,14}\.\d{2}$/)
      .optional(),
    comparison: z
      .object({
        change_percent: z.number().finite().nullable(),
        from: analyticsDay,
        to: analyticsDay,
      })
      .optional(),
  })
  .refine((value) =>
    ["sales", "membership_fees", "receipts", "expenses", "pending_expenses"].includes(value.metric)
      ? value.euros !== undefined && value.count === undefined
      : value.count !== undefined && value.euros === undefined,
  );
export const gatewayEvent = z.discriminatedUnion("type", [
  ServerAudioHealth,
  z.object({
    type: z.literal("AppAnalyticsResult"),
    turn: z.number().int().nonnegative(),
    summary: analyticsSummary,
  }),
  workspaceRequest,
  orderRequest,
  z
    .object({
      type: z.literal("AppTranslator"),
      id: z.string().uuid(),
      source: speechLocale,
      target: speechLocale,
    })
    .strict(),
  z.object({ type: z.literal("AppLanguageUnverified") }).strict(),
  z.object({ type: z.literal("AppLanguage"), language: speechLocale }).strict(),
  z.object({ type: z.literal("AppPrivateRecords"), rows: z.array(record), gervis }),
  z.object({ type: z.literal("AppAccessControlStatus"), enabled: z.boolean() }),
  z.object({
    type: z.literal("AppInspectionResult"),
    kind: z.string(),
    summary: record,
    turn,
    destination: z.object({ memberId: id.optional() }).optional(),
  }),
  z.object({ type: z.literal("AppExecutionRejected"), code: z.string() }),
  z
    .object({
      type: z.literal("AppExecutionPrepared"),
      id,
      token: id,
      action: z.string().optional(),
      enabled: z.boolean().optional(),
      summary: record.optional(),
    })
    .refine(
      (m) =>
        (typeof m.enabled === "boolean" || typeof m.summary?.label === "string") &&
        (!["wallet.topup", "wallet.topup.reverse"].includes(m.action ?? "") ||
          (typeof m.summary?.attestation === "string" && !!m.summary.attestation.trim())),
    ),
  z.object({ type: z.literal("AppExecutionExpired"), id }),
  z.object({ type: z.literal("AppExecutionCancelRequested"), id }),
  z.object({
    type: z.literal("AppExecutionResult"),
    id,
    action: z.string().optional(),
    status: z.enum(["confirmation_required", "completed", "cancelled", "uncertain"]),
  }),
  z.object({
    type: z.literal("AppUsage"),
    usage: z.object({
      remainingSeconds: count,
      estimatedMicrousd: z.number().nonnegative().nullable(),
    }),
  }),
  z.object({ type: z.literal("AppReady"), awaitingName: z.boolean().optional(), gervis }),
  z.object({
    type: z.literal("ConversationText"),
    role: z.enum(["assistant", "user"]),
    content: z.string(),
  }),
  z.object({ type: z.literal("UserStartedSpeaking"), turn }),
  z.object({ type: z.literal("AgentStartedSpeaking") }),
  z.object({ type: z.literal("AgentThinking") }),
  z.object({ type: z.literal("AgentAudioDone") }),
  z.object({
    type: z.literal("AppProposal"),
    id: z.string().min(1).max(120),
    result: proposal,
    gervis,
    shortcut: z.boolean().optional(),
    cashDay: z.string().optional(),
    correctionText: z.string().max(1200).optional(),
  }),
  z.object({ type: z.literal("AppReadFailure"), reason: z.string() }),
  z.object({
    type: z.literal("AppActivityResult"),
    summary: z.object({
      count,
      metric,
      scope: z.enum(["club", "own"]),
      from: z.string(),
      to: z.string(),
    }),
  }),
  z.object({ type: z.literal("AppCashResult"), summary }),
  z.object({ type: z.literal("AppCashPeriodResult"), summary }),
  z.object({
    type: z.literal("AppGeneticsResult"),
    summary: z.string().max(2400).optional(),
    status: z.enum(["verified", "ambiguous", "unavailable", "not_found"]).optional(),
    name: z.string(),
    sources: z.array(z.string()),
  }),
  z.object({ type: z.literal("AppError"), code: z.string() }),
  z.object({ type: z.literal("AppClosed"), code: z.string() }),
]);

export type GatewayEvent = z.infer<typeof gatewayEvent>;
