import { z } from "zod";
import { parseAccountAccess } from "../access-context.ts";
import { snoopRequestRuntime } from "../workers-ai.server.ts";
import { bindVoiceProject, configuredProject } from "../voice/project.server.ts";
import { approvedCatalogAliases } from "../voice/catalog-match.ts";
import { CatalogAliasList } from "../voice/catalog-aliases.ts";
import { createGervisSupabaseLearningStore } from "../gervis-snoop/supabase-learning-store.server.ts";
import { adaptiveAccess, adaptiveLimits, setting } from "./policy.server.ts";
import { turnStateSchema, planTurn } from "./planner.ts";
import { beginTurn } from "./charge.server.ts";
import type { BudgetClient } from "./budget.server.ts";
import { registry, resolveAction } from "./tools.server.ts";
import { infer, transcribe } from "./providers.server.ts";
import { issue, type Result } from "./protocol.ts";

const inputSchema = z
  .strictObject({
    id: z.uuid(),
    clubId: z.uuid(),
    userId: z.uuid(),
    state: turnStateSchema,
    selected: z.uuid().optional(),
    aliases: CatalogAliasList.default([]),
    text: z.string().trim().min(1).max(1200).optional(),
    audio: z.string().min(64).max(641000).optional(),
  })
  .refine((v) => !!v.text !== !!v.audio);
type Context = {
  userId: string;
  clubId: string;
  supabase: { rpc: (fn: "snoop_access_context") => PromiseLike<{ data: unknown; error: unknown }> };
};
export async function processTurn(
  raw: string,
  req: Request,
  context: Context,
  client: BudgetClient,
): Promise<Result> {
  const data = inputSchema.parse(JSON.parse(raw));
  const { userId, clubId } = context;
  const url = new URL(req.url);
  if (data.clubId !== clubId || data.userId !== userId || req.headers.get("Origin") !== url.origin)
    throw Error("AI_PERMISSION");
  const env = (snoopRequestRuntime(req, undefined) ?? {}) as Record<string, unknown>;
  const value = (k: string) => setting(env, k);
  const jwt = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (!jwt) throw Error("AI_PERMISSION");
  const verify = async () => {
    const accessData = await context.supabase.rpc("snoop_access_context");
    if (accessData.error) throw Error("ACCESS_UNAVAILABLE");
    const access = parseAccountAccess(accessData.data);
    const mode = adaptiveAccess(env, url, access, clubId, userId);
    return { access, mode };
  };
  const first = await verify();
  const state = data.state;
  const empty = (error: unknown, localOnly = false): Result => ({
    state,
    actions: [{ type: "message", text: issue(state.language, error) }],
    words: "",
    localOnly,
  });
  if (first.mode === "local") return empty(Error("AI_LOCAL"), true);
  return bindVoiceProject(configuredProject(env), async (): Promise<Result> => {
    try {
      const limits = adaptiveLimits(env);
      const meter = await beginTurn(
        client,
        { clubId, userId },
        data.id,
        first.mode === "S" ? "S" : "F",
        limits,
      );
      req.signal.throwIfAborted();
      const words = z
        .string()
        .trim()
        .min(1)
        .max(1200)
        .parse(data.text ?? (await transcribe(data.audio!, meter.charge, req.signal)));
      const wallet = value("SNOOP_WALLET_OPERATIONS_ENABLED") === "true";
      const web = !!limits.web && meter.mode === "F";
      const tools = registry(first.access, state.language, wallet, web);
      const plan = planTurn(words, state, tools, meter.mode);
      req.signal.throwIfAborted();
      let proposal;
      if (plan.model === "local") proposal = plan;
      else {
        try {
          proposal = await infer(plan, meter.charge, req.signal);
        } catch (e) {
          // A threshold crossed while waiting for the lock. The paid attempt was denied
          // before dispatch, so a single cheaper plan is safe. No retry on uncertainty.
          if (!(e instanceof Error && e.message === "AI_SAVING") || plan.model === "fast") throw e;
          Object.assign(
            plan,
            planTurn(
              words,
              state,
              tools.filter((t) => t.name !== "snoop_genetics_information"),
              "S",
            ),
          );
          proposal = await infer(plan, meter.charge, req.signal);
        }
      }
      const permitted = plan.model === "local" ? tools : plan.tools;
      const allowed = new Set(permitted.map((t) => t.name));
      const calls = proposal.calls;
      if (calls.length > 5 || calls.some((c) => !allowed.has(c.name))) throw Error("AI_PERMISSION");
      if (!calls.length) {
        const text = proposal.reply ?? issue(plan.state.language, Error("CLARIFY"));
        return { state: plan.state, actions: [{ type: "message", text }], words };
      }
      // No provider receives application results. All outputs below come from
      // typed reads or from a draft acknowledged on the originating device.
      const { access } = await verify();
      const actor = {
        access,
        actor: userId,
        url: value("SUPABASE_URL"),
        key: value("SUPABASE_PUBLISHABLE_KEY"),
        jwt,
        walletEnabled: wallet,
      };
      const aliases = async () => {
        if (value("GERVIS_LEARNING_ENABLED") !== "true") return data.aliases;
        const store = createGervisSupabaseLearningStore({
          url: actor.url,
          publishableKey: actor.key,
          jwt,
          access,
          authenticatedUserId: userId,
        });
        return [...approvedCatalogAliases(await store.list(clubId), clubId), ...data.aliases].slice(
          0,
          40,
        );
      };
      if (plan.model !== "local") {
        plan.state.last = [...(state.last ?? []), ...calls.map((c) => c.name)].slice(-4);
        if (calls.some((c) => c.name === "snoop_analytics")) delete plan.state.compare;
      }
      const actions: Result["actions"] = [];
      // Reject duplicate draft mutations even if the arguments were reordered.
      const uniqueChanges = new Set<string>();
      for (const call of calls) {
        req.signal.throwIfAborted();
        if (/snoop_(?:draft|edit|order|correct|decline)/.test(call.name)) {
          if (uniqueChanges.has(call.name)) throw Error("CLARIFY");
          uniqueChanges.add(call.name);
        }
        if (
          (call.name === "snoop_inspect" || call.name === "snoop_member_expiry") &&
          actions.some((a) => a.type !== "message")
        )
          throw Error("CLARIFY");
        const action = await resolveAction(call, {
          actor,
          words,
          aliases,
          state: plan.state,
          selected: data.selected,
          meter,
          allowed,
          signal: req.signal,
        });
        if (action.type === "message" && action.clarify)
          return { state: { ...state, language: plan.state.language }, actions: [action], words };
        actions.push(action);
        if (action.type === "stop" || action.type === "translator") break;
      }
      return { state: turnStateSchema.parse(plan.state), actions, words };
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      // No transcript, user ids, raw provider or database errors in operational logs.
      console.warn("SNOOP_ADAPTIVE", /^AI_[A-Z_]{1,28}$/.test(code) ? code : "TOOL_UNAVAILABLE");
      return empty(
        error instanceof z.ZodError ? Error("AI_RESULT") : error,
        ["AI_LOCAL", "AI_CONFIG"].includes(code),
      );
    }
  })();
}
