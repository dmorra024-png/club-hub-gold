import type { AccountAccess } from "../access-context.ts";
import { isMemberCardPath, applicationPorts } from "../voice/application-ports.ts";
import { voiceDestinations, voiceDestinationNames } from "../voice/destinations.ts";
import { compileGervisAction } from "../gervis-snoop/action-contract.ts";
import { summarizeForm } from "../gervis-snoop/workspace.ts";
import { type VoiceLanguage, voiceField } from "../gervis-snoop/voice-copy.ts";
import { conversationAllowed } from "../snoop-conversation.ts";
import { line, issue, type Result, type Action } from "./protocol.ts";
import { planTurn, type TurnState } from "./planner.ts";
import { workspaceArgs, translationPair } from "../gervis-snoop/session-tools.ts";

export function contextOnScreen(owner: string, path: string, previous: TurnState) {
  const screen = voiceDestinationNames.find((k) => voiceDestinations[k] === path);
  const state: TurnState = { ...previous, screen, filled: undefined, missing: undefined };
  const forms = {
    "member.form": "member_create",
    "product.form": "product_create",
    "category.form": "categories",
    "cash.form": "cash",
    "admin.membership_fee": "membership_fees",
    "admin.discount": "general_settings",
    "admin.collaborator_invite": "collaborators",
  } as const;
  for (const [name, target] of Object.entries(forms)) {
    const port = applicationPorts.get(owner, name);
    if (voiceDestinations[target] !== path || !port?.fieldCapabilities || port.ready?.() === false)
      continue;
    const summary = summarizeForm(target, port);
    state.screen = summary.screen;
    state.filled = summary.filled;
    state.missing = summary.missing;
    break;
  }
  if (state.screen !== previous.screen) delete state.lastField;
  const memberId = isMemberCardPath(path)
    ? applicationPorts.get(owner, "member.sections")?.snapshot?.().memberId
    : undefined;
  const selected = memberId && path === "/soci/" + memberId ? memberId : undefined;
  return { state, selected };
}
// No provider, background upload, privileged read, submit or payment at exhaustion.
// Only use the mounted app and its normal read/navigation authorization checks.
export function onDevice(text: string, state: TurnState, access: AccountAccess): Result {
  const names = [
    "snoop_open",
    "snoop_workspace",
    "snoop_language",
    "snoop_stop",
    "snoop_translator",
    "snoop_draft_member",
    "snoop_correct_surname",
    "snoop_correct_email_dot",
    "snoop_decline_phone",
  ];
  const tools = names.map((name) => ({ name, parameters: {}, description: "" }));
  const plan = planTurn(text, state, tools, "S");
  const lang = plan.state.language;
  const actions: Action[] = [];
  const result = { state: plan.state, actions, words: text, localOnly: true };
  if (!plan.calls.length)
    actions.push({ type: "message", text: plan.reply ?? issue(lang, Error("AI_LOCAL")) });
  for (const { name, args } of plan.calls) {
    if (name === "snoop_language")
      actions.push({ type: "message", text: line(lang, "Va bene.", "De acuerdo.", "Of course.") });
    else if (name === "snoop_stop") actions.push({ type: "stop" });
    else if (name === "snoop_translator")
      actions.push({ type: "translator", ...translationPair(args, lang) });
    else if (name === "snoop_workspace" && args.operation === "form_status")
      actions.push({ type: "workspace", query: workspaceArgs.parse(args) });
    else {
      const p = compileGervisAction(name, args, false, text);
      if (
        !p.ok ||
        !conversationAllowed(access, p.proposal) ||
        (!["navigate", "stop"].includes(p.proposal.intent) &&
          (!access.permissions.includes("manage_members") || state.screen !== "member_create"))
      )
        throw Error("AI_LOCAL");
      actions.push({ type: "draft", proposal: p.proposal });
    }
  }
  return result;
}
export function missingFields(l: VoiceLanguage, fields: string[], check?: string) {
  if (check && check !== "no_match")
    return check === "duplicate"
      ? line(
          l,
          "Possibile duplicato. Verifica il documento.",
          "Posible duplicado. Revisa el documento.",
          "Possible duplicate. Check the document.",
        )
      : line(l, "Verifica il documento.", "Revisa el documento.", "Check the document.");
  return fields.length
    ? fields.map((k) => voiceField(l, k)).join(", ")
    : line(
        l,
        "Campi obbligatori compilati. Verifica la bozza.",
        "Campos obligatorios completos. Revisa el borrador.",
        "Required fields filled. Review the draft.",
      );
}
