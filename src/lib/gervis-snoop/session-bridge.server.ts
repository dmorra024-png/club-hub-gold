import { LanguageContext } from "./speech-language.ts";
import { orderArgs, orderReply } from "../voice/order-draft.ts";
import type { CatalogAlias } from "../voice/catalog-aliases.ts";
import type { AccountAccess } from "../access-context.ts";
import { accessRedirect } from "../access-context.ts";
import { voiceDestinations } from "../voice/destinations.ts";
import {
  explicitLanguage,
  languageArgs,
  mayUseSession,
  sessionTools,
  translationPair,
  translatorReply,
  workspaceArgs,
  workspaceReply,
} from "./session-tools.ts";
type Language = "it" | "es" | "en";
type Send = (obj: Record<string, unknown>) => void;
type Call = { name: string; id: string; arguments: string };
type Pending = {
  id: string;
  call: Call;
  operation: string;
  timer: ReturnType<typeof setTimeout>;
  turn: number;
  access: AccountAccess;
};
const failure = (reason: string) => ({ ok: false, reason, status: "rejected" });
export class SessionBridge {
  private pending?: Pending;
  private current: Language;
  private locale = new LanguageContext();
  private changedTurn = -1;
  private queued?: Language;
  private changing?: {
    language: Language;
    turn: number;
    speak: boolean;
    prompt: boolean;
    call?: Call;
    expired?: boolean;
    timer: ReturnType<typeof setTimeout>;
  };
  get language() {
    return this.current;
  }
  observe(text: string, access: AccountAccess) {
    if (!mayUseSession(access, "snoop_language")) return;
    const target = this.locale.decide(text, this.current, this.io.turn());
    if (!target) return;
    if (this.changing) {
      this.queued = target === this.changing.language ? undefined : target;
    } else if (target !== this.current) this.switchLanguage(target);
  }
  private switchLanguage(language: Language, call?: Call) {
    // Voice Agent ACKs have no request ID. Serialize updates independently
    // of form receipts so an in-flight language change never loses a draft.
    const turn = this.io.turn();
    this.changing = {
      language,
      call,
      turn,
      speak: false,
      prompt: false,
      timer: setTimeout(() => {
        if (!this.changing) return;
        if (this.changing.call) this.reject(this.changing.call, "outcome_unverified");
        this.changing.call = undefined;
        this.changing.expired = true;
        this.io.app({ type: "AppLanguageUnverified" });
        // Drain any delayed ACKs before starting another change.
      }, 5000),
    };
    try {
      this.io.change(language);
    } catch {
      clearTimeout(this.changing.timer);
      this.changing = undefined;
      if (call) this.reject(call, "unavailable");
      this.io.app({ type: "AppLanguageUnverified" });
    }
  }
  private readonly io: {
    aliases?: () => readonly CatalogAlias[];
    app: Send;
    provider: Send;
    turn: () => number;
    change: (lang: Language) => void;
    reference: (id: string) => string;
  };
  constructor(language: Language, io: SessionBridge["io"]) {
    this.current = language;
    this.io = io;
  }
  handles(name: string) {
    return sessionTools.some((tool) => tool.name === name);
  }
  private answer(call: Call, result: Record<string, unknown>) {
    this.io.provider({
      type: "FunctionCallResponse",
      name: call.name,
      id: call.id,
      content: JSON.stringify({ ...result, persisted: false }),
    });
  }
  private finish(result: Record<string, unknown>) {
    const active = this.pending;
    if (!active) return;
    clearTimeout(active.timer);
    this.pending = undefined;
    this.answer(active.call, result);
  }
  dispose() {
    clearTimeout(this.changing?.timer);
    this.changing = undefined;
    this.queued = undefined;
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
  }
  reject(call: Call, reason: string) {
    this.answer(call, failure(reason));
  }
  start(call: Call, text: string, access: AccountAccess) {
    if (this.pending && call.name !== "snoop_language") return this.reject(call, "still_waiting");
    if (!mayUseSession(access, call.name)) return this.reject(call, "permission");
    try {
      const args = JSON.parse(call.arguments);
      const id = crypto.randomUUID();
      const wait = (operation: string) => {
        this.pending = {
          id,
          call,
          operation,
          access,
          turn: this.io.turn(),
          timer: setTimeout(
            () => this.finish(failure("outcome_unverified")),
            operation === "order" ? 14000 : 5000,
          ),
        };
      };
      if (call.name === "snoop_language") {
        const { language } = languageArgs.parse(args);
        if (!explicitLanguage(text, language))
          return this.reject(call, "explicit_request_required");
        if (this.changing) {
          if (this.changing.expired) return this.reject(call, "outcome_unverified");
          if (this.changing.language === language && !this.changing.call) {
            this.changing.call = call;
            return;
          }
          return this.reject(call, "still_waiting");
        }
        if (language === this.current)
          return this.answer(call, {
            ok: true,
            status: this.changedTurn === this.io.turn() ? "applied" : "unchanged",
            language,
          });
        this.switchLanguage(language, call);
      } else if (call.name === "snoop_order_draft") {
        const query = orderArgs.parse(args);
        wait("order");
        this.io.app({ type: "AppOrderDraft", id, query, aliases: this.io.aliases?.() ?? [] });
      } else if (call.name === "snoop_translator") {
        const pair = translationPair(args, this.current);
        wait("translator");
        this.io.app({ type: "AppTranslator", id, ...pair });
      } else if (call.name === "snoop_workspace") {
        const query = workspaceArgs.parse(args);
        if (!mayUseSession(access, call.name, query.operation))
          return this.reject(call, "permission");
        wait(query.operation);
        this.io.app({ type: "AppWorkspace", id, query });
      } else this.reject(call, "unsupported");
    } catch {
      if (this.pending?.call.id === call.id) this.finish(failure("unavailable"));
      else this.reject(call, "format");
    }
  }
  providerUpdate(type: string) {
    const p = this.changing;
    if (!p) return;
    if (type === "SpeakUpdated") p.speak = true;
    if (type === "PromptUpdated") p.prompt = true;
    if (!p.speak || !p.prompt) return;
    clearTimeout(p.timer);
    this.changing = undefined;
    this.current = p.language;
    this.changedTurn = p.turn;
    this.io.app({ type: "AppLanguage", language: this.current });
    if (p.call) this.answer(p.call, { ok: true, status: "applied", language: this.current });
    const next = this.queued;
    this.queued = undefined;
    if (next && next !== this.current) this.switchLanguage(next);
  }
  receive(input: unknown) {
    const p = this.pending;
    if (!p) return;
    if (p.operation === "order") {
      const receipt = orderReply.safeParse(input);
      if (!receipt.success || receipt.data.id !== p.id) return;
      if (this.io.turn() !== p.turn) return this.finish(failure("superseded"));
      return this.finish(receipt.data.result);
    }
    const response =
      p.operation === "translator"
        ? translatorReply.safeParse(input)
        : workspaceReply.safeParse(input);
    if (!response.success || response.data.id !== p.id) return;
    if (this.io.turn() !== p.turn) return this.finish(failure("superseded"));
    const reply = response.data;
    if (reply.type === "AppTranslatorResult")
      return this.finish(
        reply.opened ? { ok: true, status: "opened" } : failure("translator_unavailable"),
      );
    const result = reply.result;
    if (p.operation === "form_status" && result.status === "form") {
      if (accessRedirect(p.access, voiceDestinations[result.data.screen]))
        return this.finish(failure("permission"));
      return this.finish({ ok: true, status: "read", ...result.data });
    }
    if (
      (p.operation === "selected_member" || p.operation === "choose_member") &&
      result.status === "member" &&
      p.access.permissions.includes("manage_members")
    ) {
      // A reference is only a locator. Every subsequent inspect is authorized again by the database.
      return this.finish({
        ok: true,
        status: p.operation === "choose_member" ? "opened" : "read",
        reference: this.io.reference(result.memberId),
      });
    }
    this.finish(failure("selection_or_form_unavailable"));
  }
}
