import { requestedSwitch } from "./planner.ts";
import { z } from "zod";
import { agentSettings, authorizeProposal } from "../voice/agent-settings.server.ts";
import { voiceCatalogSearch } from "../voice/catalog-read.server.ts";
import { voiceRecordsRead } from "../voice/records-read.server.ts";
import { voiceMemberRequirements } from "../voice/member-requirements.server.ts";
import { voiceInspect } from "../voice/inspect.server.ts";
import { orderRequest } from "../voice/order-draft.ts";
import type { CatalogAlias } from "../voice/catalog-aliases.ts";
import {
  advertised,
  mayUseSession,
  translationPair,
  workspaceArgs,
  languageArgs,
} from "../gervis-snoop/session-tools.ts";
import { isGervisAction, compileGervisAction } from "../gervis-snoop/action-contract.ts";
import { runAnalytics } from "../gervis-snoop/analytics.server.ts";
import { voiceActivitySummary } from "../gervis-snoop/activity-summary.server.ts";
import {
  resolveGervisCashPeriod,
  resolveGervisCashOpenerDay,
} from "../gervis-snoop/read-arguments.ts";
import { voiceCashOpenersToday } from "../voice/cash-openers.server.ts";
import { gervisSpokenRead } from "../gervis-snoop/read-presentation.ts";
import { voiceField, type VoiceLanguage } from "../gervis-snoop/voice-copy.ts";
import type { AccountAccess } from "../access-context.ts";
import { publicSearch } from "./public-search.server.ts";
import { line, type Action } from "./protocol.ts";
import type { TurnState, Tool } from "./planner.ts";
import type { beginTurn } from "./charge.server.ts";

const reads = new Set([
  "snoop_cash_period",
  "snoop_cash_today",
  "snoop_cash_day",
  "snoop_cash_openers_today",
  "snoop_analytics",
  "snoop_activity_summary",
  "snoop_records_search",
  "snoop_inspect",
  "snoop_member_requirements",
  "snoop_member_expiry",
  "snoop_genetics_information",
  "snoop_catalog_search",
  "snoop_translator",
  "snoop_workspace",
  "snoop_language",
  "snoop_order_draft",
]);
export function registry(
  access: AccountAccess,
  language: VoiceLanguage,
  wallet: boolean,
  web: boolean,
): Tool[] {
  return agentSettings(language, 16000, undefined, false, wallet, true)
    .agent.think.functions.filter(
      (t) =>
        (reads.has(t.name) || isGervisAction(t.name)) &&
        advertised(t.name, access) &&
        (web || t.name !== "snoop_genetics_information"),
    )
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}
const metrics: Record<string, string[]> = {
  receipts: ["Incassi", "Ingresos", "Receipts"],
  sales: ["Vendite", "Ventas", "Sales"],
  membership_fees: ["Quote", "Cuotas", "Fees"],
  expenses: ["Spese pagate", "Gastos pagados", "Paid expenses"],
  pending_expenses: ["Spese in sospeso", "Gastos pendientes", "Pending expenses"],
  new_members: ["Nuovi soci", "Nuevos socios", "New members"],
  new_products: ["Nuovi prodotti", "Nuevos productos", "New products"],
  stock_movements: ["Movimenti", "Movimientos", "Movements"],
  expiring_memberships: ["Scadenze", "Vencimientos", "Expirations"],
  renewal_receipts: ["Ricevute di rinnovo", "Recibos de renovación", "Renewal receipts"],
  completed_orders: ["Ordini completati", "Pedidos completados", "Completed orders"],
  cancelled_orders: ["Ordini annullati", "Pedidos anulados", "Cancelled orders"],
  membership_receipts: ["Ricevute quote", "Recibos de cuotas", "Membership receipts"],
};
function report(language: VoiceLanguage, row: Record<string, unknown>) {
  const say = (it: string, es: string, en: string) => line(language, it, es, en);
  const label = metrics[String(row.metric)]?.[{ it: 0, es: 1, en: 2 }[language]];
  if (!label) throw Error("READ_INVALID");
  const period = (r: Record<string, unknown>) =>
    r.from === r.to ? r.from : [r.from, r.to].join(" – ");
  const value = (r: Record<string, unknown>) => {
    if (typeof r.euros === "string" && /^-?\d+(?:\.\d{1,2})?$/.test(r.euros))
      return (language === "en" ? r.euros : r.euros.replace(".", ",")) + " €";
    if (Number.isSafeInteger(r.count)) return String(r.count);
    throw Error("READ_INVALID");
  };
  const parts = [
    label,
    row.scope === "own" ? say("solo tuoi", "solo tuyos", "yours only") : null,
    row.cash_only ? say("contanti", "efectivo", "cash") : null,
    period(row),
    value(row),
  ];
  if (row.comparison) {
    const c = row.comparison as Record<string, unknown>;
    parts.push(say("Confronto", "Comparación", "Comparison"), period(c), value(c));
    if (c.change_percent != null) parts.push(String(c.change_percent) + "%");
  }
  return parts.filter(Boolean).join(" · ");
}

export type Actor = {
  access: AccountAccess;
  actor: string;
  url: string;
  key: string;
  jwt: string;
  walletEnabled: boolean;
};
type Execution = {
  actor: Actor;
  words: string;
  aliases: () => Promise<CatalogAlias[]>;
  state: TurnState;
  selected?: string;
  meter: Awaited<ReturnType<typeof beginTurn>>;
  allowed: Set<string>;
  signal: AbortSignal;
};
export async function resolveAction(
  { name, args }: { name: string; args: Record<string, unknown> },
  ctx: Execution,
): Promise<Action> {
  const { actor: a, words, state, aliases } = ctx;
  const { access } = a;
  if (!ctx.allowed.has(name) || !access.clubId || !advertised(name, access))
    throw Error("AI_PERMISSION");
  const language = state.language;
  const say = (it: string, es: string, en: string) => line(language, it, es, en);
  const message = (text: string, silent = false): Action => ({ type: "message", text, silent });
  const lookup = (q: unknown) =>
    voiceCatalogSearch(a.url, a.key, a.jwt, access, q, fetch, ctx.signal);
  if (isGervisAction(name)) {
    const compiled = compileGervisAction(name, args, a.walletEnabled, words);
    if (!compiled.ok) throw Error("AI_RESULT");
    if (compiled.proposal.intent === "stop") return { type: "stop" };
    const category = compiled.proposal.product.category;
    const catalog = { categories: [] as string[], products: [] as string[] };
    if (category) {
      const result = await lookup({ kind: "categories", query: category });
      if (result.status !== "matched" || result.truncated || result.matches.length !== 1)
        throw Error("CATEGORY_AMBIGUOUS");
      catalog.categories = result.matches;
    }
    const accepted = authorizeProposal(compiled.proposal, access, catalog, [], {
      preserveNewProductName: true,
    });
    if (!accepted.ok)
      throw Error(
        "reason" in accepted && accepted.reason === "permission" ? "AI_PERMISSION" : "AI_RESULT",
      );
    return { type: "draft", proposal: accepted.proposal };
  }
  switch (name) {
    case "snoop_language": {
      const target = languageArgs.parse(args).language;
      if (requestedSwitch(words) !== target) throw Error("AI_RESULT");
      state.language = target;
      return message(line(target, "Va bene.", "De acuerdo.", "Of course."));
    }
    case "snoop_translator":
      return { type: "translator", ...translationPair(args, language) };
    case "snoop_workspace": {
      const query = workspaceArgs.parse(args);
      if (!mayUseSession(access, name, query.operation)) throw Error("AI_PERMISSION");
      return { type: "workspace", query };
    }
    case "snoop_order_draft": {
      if (!mayUseSession(access, name)) throw Error("AI_PERMISSION");
      if (
        args.operation === "clear" &&
        !/\b(annulla|cancella|svuota|anula|cancela|vac[ií]a|discard|clear|cancel)\b/i.test(words)
      )
        throw Error("AI_RESULT");
      return {
        type: "order",
        request: orderRequest.parse({
          type: "AppOrderDraft",
          id: crypto.randomUUID(),
          query: args,
          aliases: await aliases(),
        }),
      };
    }
    case "snoop_member_requirements": {
      z.strictObject({}).parse(args);
      const r = await voiceMemberRequirements(a);
      return message([...new Set(r.required)].map((k) => voiceField(language, k)).join(", "));
    }
    case "snoop_catalog_search": {
      const result = await voiceCatalogSearch(
        a.url,
        a.key,
        a.jwt,
        access,
        args,
        fetch,
        ctx.signal,
        await aliases(),
      );
      const choose = result.truncated || result.status === "ambiguous";
      return {
        type: "message",
        text: result.matches.length
          ? (choose ? say("Quale articolo? ", "¿Cuál? ", "Which item? ") : "") +
            result.matches.join(" · ")
          : say("Nessuna corrispondenza.", "Sin coincidencias.", "No matches."),
        silent: true,
        clarify: choose || !result.matches.length,
      };
    }
    case "snoop_genetics_information": {
      const { name: query, breeder } = z
        .strictObject({
          name: z.string().min(3).max(100),
          breeder: z.string().min(3).max(100).optional(),
        })
        .parse(args);
      const clubId = access.clubId;
      const result = await ctx.meter.web(() =>
        publicSearch({ clubId, userId: a.actor, query, breeder, language }),
      );
      return { type: "message", text: result.reply, links: result.links };
    }
    case "snoop_activity_summary":
      return message(report(language, await voiceActivitySummary(a, args)));
    case "snoop_cash_openers_today": {
      const day = resolveGervisCashOpenerDay(args);
      const summary = await voiceCashOpenersToday(a, new Date(day + "T12:00:00Z"));
      const details = summary.opened.map(
        (s) =>
          s.operator +
          " · " +
          new Date(s.at).toLocaleTimeString(language, { timeZone: "Europe/Madrid" }),
      );
      return message(
        [
          day,
          ...details,
          summary.truncated
            ? "…"
            : !details.length
              ? say("Nessun risultato", "Sin resultados", "No results")
              : "",
        ]
          .filter(Boolean)
          .join(" · "),
        true,
      );
    }
    case "snoop_cash_today":
    case "snoop_cash_day":
    case "snoop_cash_period":
    case "snoop_analytics": {
      let query = args;
      if (name !== "snoop_analytics") {
        const day =
          name === "snoop_cash_period"
            ? null
            : resolveGervisCashOpenerDay(
                name === "snoop_cash_today" ? z.strictObject({}).parse(args) : args,
              );
        const period = day
          ? { from: day, to: day, collaborator: undefined }
          : resolveGervisCashPeriod(args);
        if (period.collaborator) throw Error("AI_RESULT");
        query = { metric: "receipts", from: period.from, to: period.to };
      }
      const result = await runAnalytics(a, query, state.analytics);
      if (!state.compare || !state.analytics) state.analytics = result.context;
      return message(report(language, result.summary));
    }
    case "snoop_records_search": {
      const r = await voiceRecordsRead({ ...a, includeProductPrices: true }, args);
      const labels = r.rows
        .map((row) =>
          [
            "first_name",
            "last_name",
            "name",
            "stock",
            "unit_type",
            "sell_price",
            "description",
            "amount_cents",
            "status",
            "opened_at",
            "reference",
          ]
            .flatMap((k) => {
              const val = (row as Record<string, unknown>)[k];
              if (k === "amount_cents" && Number.isSafeInteger(val))
                return [(Number(val) / 100).toFixed(2) + " €"];
              return typeof val === "string" || typeof val === "number"
                ? [String(val).slice(0, 100)]
                : [];
            })
            .join(" "),
        )
        .filter(Boolean);
      return {
        type: "message",
        silent: true,
        text: labels.length
          ? labels.join(" · ") + (r.truncated ? " …" : "")
          : say("Nessun risultato.", "Sin resultados.", "No results."),
        clarify: labels.length !== 1 || r.truncated,
      };
    }
    case "snoop_member_expiry":
    case "snoop_inspect": {
      // Only the visible member, never a model-generated id. RLS and the caller's
      // current permissions still apply even if the client lies about its screen.
      const query = z
        .strictObject({
          reference: z.literal("selected"),
          kind: z.enum(["member_history", "member_expiry", "wallet_balance"]).optional(),
        })
        .parse(args);
      const kind = name === "snoop_member_expiry" ? "member_expiry" : query.kind;
      if (!kind || !ctx.selected) throw Error("CLARIFY");
      const checked = await voiceInspect(a, { id: ctx.selected, kind });
      const data = gervisSpokenRead(checked.summary) as Record<string, unknown>;
      if (kind === "member_history")
        return message(
          say("Ordini", "Pedidos", "Orders") + " · " + data.count + (data.hasMore ? " +" : ""),
          true,
        );
      const val = kind === "member_expiry" ? data.expiresAt : data.balanceEuros;
      if (typeof val !== "string") throw Error("READ_UNAVAILABLE");
      return message(kind === "member_expiry" ? val : val + " €", true);
    }
    default:
      throw Error("AI_RESULT");
  }
}
