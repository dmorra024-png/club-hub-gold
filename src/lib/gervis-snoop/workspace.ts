import type { z } from "zod";
import { applicationPorts, isMemberCardPath, type VoicePort } from "../voice/application-ports.ts";
import { voiceDestinations, type VoiceDestination } from "../voice/destinations.ts";
import { formState, workspaceRequest, workspaceReply } from "./session-tools.ts";
import { isAdult } from "../member-administration.ts";

const mountedForms: [string, VoiceDestination][] = [
  ["member.form", "member_create"],
  ["product.form", "product_create"],
  ["category.form", "categories"],
  ["cash.form", "cash"],
  ["admin.membership_fee", "membership_fees"],
  ["admin.discount", "general_settings"],
  ["admin.collaborator_invite", "collaborators"],
];
export function summarizeForm(screen: VoiceDestination, port: VoicePort) {
  const caps = port.fieldCapabilities?.();
  if (!caps || !port.snapshot || port.ready?.() === false) throw Error("SNOOP_FORM_UNAVAILABLE");
  const values = port.snapshot();
  const visible: string[] = [],
    editable: string[] = [],
    filled: string[] = [],
    missing: string[] = [];
  const manual = port.manualChecks?.() ?? {};
  for (const [name, field] of Object.entries(caps)) {
    if (!field.visible || name.startsWith("avalador_")) continue;
    visible.push(name);
    if (field.editable) editable.push(name);
    if (name === "birth_date" ? isAdult(values[name]) : String(values[name] ?? "").trim() !== "")
      filled.push(name);
    else if (field.required || name === "birth_date") missing.push(name);
  }
  for (const [name, done] of Object.entries(manual)) {
    visible.push(name);
    if (done) filled.push(name);
    else missing.push(name);
  }
  const check = screen === "member_create" && visible.includes("dni_number") ? port.documentCheck?.() : undefined;
  return formState.parse({ screen, visible, editable, filled, missing, ...(check ? {document_check:check} : {}) });
}
export async function handleWorkspaceRequest(
  message: z.infer<typeof workspaceRequest>,
  owner: string,
  current: () => boolean,
  send: (data: Record<string, unknown>) => unknown,
) {
  const { id, query } = workspaceRequest.parse(message);
  const reply = (result: unknown) => {
    if (current()) send(workspaceReply.parse({ type: "AppWorkspaceResult", id, result }));
  };
  try {
    if (!current()) return;
    if (query.operation === "form_status") {
      for (const [portName, screen] of mountedForms) {
        const form = applicationPorts.get(owner, portName);
        if (form?.fieldCapabilities && location.pathname === voiceDestinations[screen]) {
          reply({ status: "form", data: summarizeForm(screen, form) });
          return;
        }
      }
    } else {
      let chosen: string | undefined;
      if (query.operation === "choose_member") {
        const search = applicationPorts.get(owner, "members.search");
        if (!search?.choose || !search.ready?.() || location.pathname !== voiceDestinations.members)
          throw Error("SNOOP_FORM_UNAVAILABLE");
        chosen = await search.choose(query.position);
        if (!chosen) throw Error("MEMBER_NOT_FOUND");
      }
      const card = await applicationPorts.wait(owner, "member.sections", current, 2800);
      const memberId = card.snapshot?.().memberId;
      if (
        memberId &&
        (!chosen || memberId === chosen) &&
        isMemberCardPath(location.pathname) &&
        location.pathname === "/soci/" + memberId
      ) {
        reply({ status: "member", memberId });
        return;
      }
    }
  } catch {}
  reply({ status: "unavailable" });
}
