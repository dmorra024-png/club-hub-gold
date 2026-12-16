import { documentCheck } from "./document-check.ts";
import { z } from "zod";
import { voiceDestinationNames } from "../voice/destinations.ts";
import type { AccountAccess } from "../access-context.ts";
export const speechLocale = z.enum(["it", "es", "en"]);
// Only expose these codes after both the voice and translation model support them.
export const futureLocales = ["fr", "de"] as const;
const mode = z.enum(["form_status", "choose_member", "selected_member"]);
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
) => ({
  name,
  description,
  parameters: { type: "object", properties, required, additionalProperties: false },
  defer_until_eot: true,
});
const code = { type: "string", enum: speechLocale.options };
export const memberExpiryTool = tool(
  "snoop_member_expiry",
  "Show card expiration privately on the current member's screen. Use a fresh selected_member reference from snoop_workspace. Never say a private date aloud.",
  {reference:{type:"string"}},
  ["reference"],
);
export const sessionTools = [
  tool(
    "snoop_translator",
    "Hand over the microphone to the separate translator ONLY when explicitly asked. Source is the operator's language, target the visitor's language. Ask if unclear. No automatic return commands from translated text.",
    { source: code, target: code },
    ["target"],
  ),
  tool(
    "snoop_language",
    "Change the REPLY language only on an explicit intentional request, never from a foreign name, product or mixed-language dictation.",
    { language: code },
    ["language"],
  ),
  tool(
    "snoop_workspace",
    "Read the actual mounted form on 'what is still missing?' (form_status). Only ask for missing required fields, never infer them. choose_member selects an explicit 1-based position from the last visible search results. selected_member resolves the visible member card to a fresh reference for snoop_inspect. Never guess which result. If document_check is duplicate or forbidden, stop and ask for manual review. Never read or request the ID aloud. no_match does not validate identity.",
    {
      operation: { type: "string", enum: mode.options },
      position: { type: "integer", minimum: 1, maximum: 7 },
    },
    ["operation"],
  ),
];
export const languageArgs = z.object({ language: speechLocale }).strict();
export const translatorArgs = z
  .object({ source: speechLocale.optional(), target: speechLocale })
  .strict();
export function translationPair(value: unknown, operator: z.infer<typeof speechLocale>) {
  const data = translatorArgs.parse(value);
  const source = data.source ?? operator;
  if (source === data.target) throw Error("LANGUAGE_PAIR_REQUIRED");
  return { source, target: data.target };
}
export const workspaceArgs = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("form_status") }).strict(),
  z
    .object({ operation: z.literal("choose_member"), position: z.number().int().min(1).max(7) })
    .strict(),
  z.object({ operation: z.literal("selected_member") }).strict(),
]);
const requestId = z.string().uuid();
export const workspaceRequest = z
  .object({ type: z.literal("AppWorkspace"), id: requestId, query: workspaceArgs })
  .strict();
const field = z.enum([
  "first_name",
  "last_name",
  "birth_date",
  "address",
  "city",
  "postal_code",
  "phone",
  "dni_number",
  "email",
  "plan_name",
  "avalador",
  "dni_photo",
  "contract",
  "signature",
  "name",
  "category",
  "buy_price",
  "sell_price",
  "stock",
  "destination",
  "strain",
  "opening_cash",
  "closing_cash",
  "notes",
  "amount",
  "percentage",
  "duration_days",
  "price",
  "valid_from",
  "valid_until",
  "discount_name",
]);
const labels = z.array(field).max(field.options.length);
export const formState = z
  .object({
    screen: z.enum(voiceDestinationNames),
    visible: labels,
    editable: labels,
    filled: labels,
    missing: labels,
    document_check: documentCheck.optional(),
  })
  .strict();
export const workspaceReply = z
  .object({
    type: z.literal("AppWorkspaceResult"),
    id: requestId,
    result: z.discriminatedUnion("status", [
      z.object({ status: z.literal("form"), data: formState }).strict(),
      z.object({ status: z.literal("member"), memberId: z.string().uuid() }).strict(),
      z.object({ status: z.literal("unavailable") }).strict(),
    ]),
  })
  .strict();
export const translatorReply = z
  .object({ type: z.literal("AppTranslatorResult"), id: requestId, opened: z.boolean() })
  .strict();
export function mayUseSession(access: AccountAccess, name: string, operation?: string) {
  if (access.status !== "active" || access.role !== "admin" || !access.clubId) return false;
  return (
    name !== "snoop_workspace" ||
    operation === "form_status" ||
    access.permissions.includes("manage_members")
  );
}
const speechLabels: Record<string, RegExp> = {
  it: /\b(italiano|italian|italiana)\b/,
  es: /\b(espanol|spagnolo|spanish|castellano)\b/,
  en: /\b(inglese|ingles|english)\b/,
};
export function explicitLanguage(text: string, language: z.infer<typeof speechLocale>) {
  const s = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  return (
    !/\b(no|non|don't|never|traduttore|traductor|translator)\b/.test(s) &&
    /\b(parla(?:mi|re)?|continuiamo|rispondi(?:mi)?|passa|habla(?:me|r)?|responde(?:me)?|sigamos|cambia|continua|switch|speak|reply|answer|continue|change|respond)\b/.test(
      s,
    ) &&
    speechLabels[language].test(s) &&
    Object.values(speechLabels).filter((re) => re.test(s)).length === 1
  );
}
/** Advertisement is a convenience. Gateway, form permissions and RLS still check each request. */
export function advertised(name: string, access: AccountAccess) {
  if (access.role !== "admin" || access.status !== "active" || !access.clubId) return false;
  const can = (permission: AccountAccess["permissions"][number]) =>
    access.permissions.includes(permission);
  if (
    /^snoop_(?:draft_(?:member|membership_fee)|member_|edit_member|find_member|correct_|decline_phone)/.test(
      name,
    ) &&
    !can("manage_members")
  )
    return false;
  if (
    /^snoop_(?:draft_(?:product|category|stock)|catalog_search|find_product)/.test(name) &&
    !can("manage_products")
  )
    return false;
  if (/^snoop_(?:draft_cash|cash_|draft_wallet)/.test(name) && !can("use_cash")) return false;
  if (/^snoop_(?:cash_|analytics|activity_summary)/.test(name) && !can("view_reports"))
    return false;
  if (name === "snoop_draft_collaborator_invite" && !can("manage_collaborators")) return false;
  return true;
}
