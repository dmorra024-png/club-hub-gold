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
  next?: Language;
  speak?: boolean;
  prompt?: boolean;
};
const failure = (reason: string) => ({ ok: false, reason, status: "rejected" });
export class SessionBridge {
  private pending?: Pending;
  private current: Language;
  private readonly io: {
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
    this.dispose();
    this.answer(active.call, result);
  }
  dispose() {
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
  }
  reject(call: Call, reason: string) {
    this.answer(call, failure(reason));
  }
  start(call: Call, text: string, access: AccountAccess) {
    if (this.pending) return this.reject(call, "still_waiting");
    if (!mayUseSession(access, call.name)) return this.reject(call, "permission");
    try {
      const args = JSON.parse(call.arguments);
      const id = crypto.randomUUID();
      const wait = (operation: string, next?: Language) => {
        this.pending = {
          id,
          call,
          operation,
          access,
          next,
          turn: this.io.turn(),
          timer: setTimeout(() => this.finish(failure("outcome_unverified")), 5000),
        };
      };
      if (call.name === "snoop_language") {
        const { language } = languageArgs.parse(args);
        if (!explicitLanguage(text, language))
          return this.reject(call, "explicit_request_required");
        if (language === this.current)
          return this.answer(call, { ok: true, status: "unchanged", language });
        wait("language", language);
        this.io.change(language);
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
      if (this.pending) this.finish(failure("unavailable"));
      else this.reject(call, "format");
    }
  }
  providerUpdate(type: string) {
    const p = this.pending;
    if (!p || !p.next) return;
    if (type === "SpeakUpdated") p.speak = true;
    if (type === "PromptUpdated") p.prompt = true;
    if (p.speak && p.prompt) {
      this.current = p.next;
      this.io.app({ type: "AppLanguage", language: this.current });
      this.finish({ ok: true, status: "applied", language: this.current });
    }
  }
  receive(input: unknown) {
    const p = this.pending;
    if (!p) return;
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
