import {
  ConversationProposal,
  conversationAllowed,
  targetPath,
  type ConversationProposalValue,
} from "./snoop-conversation.ts";
import { applicationPorts, isMemberCardPath, type VoicePort } from "./voice/application-ports.ts";
import type { AccountAccess } from "./access-context.ts";
import { parseCashCents, calendarDate } from "./member-administration.ts";
import { correctEmailDot,removeSingleLocalEmailDot } from "./gervis-snoop/email-correction.ts";
import { correctSurnameLetter,spelledSurname } from "./gervis-snoop/surname-correction.ts";
import {
  assertWritableVoiceFields,
  awaitVoicePatchApplied,
  sameVoiceFieldValue,
} from "./voice/form-capabilities.ts";
const formOwners = new WeakMap<object, Map<string, VoicePort>>();
export function protectedVoicePatch(
  current: Record<string, string>,
  last: Record<string, string>,
  patch: Record<string, string>,
  fields?: ReturnType<NonNullable<VoicePort["fieldCapabilities"]>>,
) {
  const applied: Record<string, string> = {},
    skipped: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (
      Object.hasOwn(last, key)
        ? !sameVoiceFieldValue(current[key], last[key], fields?.[key])
        : !!current[key]
    )
      skipped.push(key);
    else applied[key] = value;
  }
  return { applied, skipped };
}
export async function applyDeepgramDraft(
  value: unknown,
  options: {
    access: AccountAccess;
    owner?: string;
    navigate: (path: string) => Promise<unknown> | void;
    path: () => string;
    current: () => boolean;
    last: Record<string, Record<string, string>>;
    reportDay?: string;
    operatorWords?:string;
    verifyNavigation?: boolean;
    accessControlEnabled?: () => Promise<boolean>;
  },
) {
  const parsed = ConversationProposal.safeParse(value);
  if (!parsed.success || !conversationAllowed(options.access, parsed.data))
    throw Error("SNOOP_PROPOSAL_NOT_AUTHORIZED");
  const p = parsed.data;
  if (!options.current()) throw Error("SNOOP_STALE_PROPOSAL");
  const from = options.path(),
    to = p.target ? targetPath[p.target] : null;
  if (options.verifyNavigation && p.target === "access_control") {
    // Preserve the operator's current form if the club has disabled check-in.
    // The target also verifies the setting before it exposes the scanner.
    const enabled = await options.accessControlEnabled?.();
    if (!options.current() || options.path() !== from) throw Error("SNOOP_STALE_PROPOSAL");
    if (enabled === false) throw Error("SNOOP_ACCESS_DISABLED");
    if (enabled !== true) throw Error("SNOOP_FORM_UNAVAILABLE");
  }
  if (to && to !== from) {
    await options.navigate(to);
    const until = performance.now() + 2500;
    while (options.current() && options.path() === from && performance.now() < until)
      await new Promise((r) => setTimeout(r, 20));
    if (options.verifyNavigation && options.path() !== to) throw Error("SNOOP_FORM_UNAVAILABLE");
  }
  const needsMemberCard =
    ["member_edit", "member_section"].includes(p.intent) ||
    (p.intent === "administrative_draft" &&
      ["member_discount", "wallet_topup"].includes(p.form!.kind));
  if (needsMemberCard && !isMemberCardPath(options.path()))
    throw Error("SNOOP_FORM_UNAVAILABLE_MEMBER_CARD");
  const valid = () => options.current() && options.path() === (to ?? from);
  const port = async (name: string) => {
    const found = await applicationPorts.wait(options.owner ?? "", name, valid);
    if (!valid()) throw Error("SNOOP_STALE_PROPOSAL");
    return found;
  };
  // Gervis only: a URL transition is not enough to claim that the member
  // form is usable. Wait for the REAL registered form port to become ready.
  // Legacy Pilot retains its previous behavior.
  if (options.verifyNavigation && p.intent === "navigate" && p.target === "member_create")
    await port("member.form");
  if(options.verifyNavigation && to && typeof document!=="undefined")
    await port("screen:"+to);
  if(options.verifyNavigation && p.intent==="navigate" && p.target){
    if(["expenses","suppliers","purchases","finances"].includes(p.target)){
      const finance=await port("finance.page");
      if(p.target!=="finances"){
        finance.open?.(p.target);
        await awaitVoicePatchApplied(()=>finance.snapshot!(),{section:p.target},valid);
      }
    }
    if(p.target==="discounts"){
      const discounts=await port("admin.discount");
      discounts.reveal?.(["discounts"])
    }
    if(p.target==="members")await port("members.search");
    if(p.target==="access_control")await port("access.control");
  }
  let skipped: string[] = [];
  let applied: string[] = [];
  let searchOutcome: "opened" | "multiple" | undefined;
  if (
    p.target &&
    ["products", "product_create", "categories", "stock", "warehouse"].includes(p.target)
  ) {
    const page = await port("products.page");
    if (!page.open) throw Error("SNOOP_FORM_UNAVAILABLE");
    page.open(p.target, p.query);
    if (options.verifyNavigation && p.intent === "navigate") {
      if (p.target === "warehouse"&&typeof document!=="undefined")await port("warehouse.list");
      if (p.target === "product_create") await port("product.form");
      if (p.target === "categories") await port("category.form");
      if (p.target === "products" || p.target === "stock") await port("stock.list");
    }
    if (options.verifyNavigation && p.intent === "search") {
      const list = await port("stock.list");
      if (!list.search || !list.snapshot) throw Error("SNOOP_FORM_UNAVAILABLE");
      const result = await list.search(p.query ?? "");
      if (result === "not_found") throw Error("SNOOP_PRODUCT_NOT_FOUND");
      if (result !== "opened" && result !== "multiple") throw Error("SNOOP_FORM_UNAVAILABLE");
      await awaitVoicePatchApplied(list.snapshot, { query: p.query!, filter: "all" }, valid);
      searchOutcome = result;
    }
    if (p.intent === "stock_draft" && p.stock_movement) {
      // Older mounted pages own this capability themselves. The split stock
      // list supplies the actual rendered confirmation state as well.
      const list = page.stageStock ? page : await port("stock.list");
      const result = list.stageStock?.(p.stock_movement.name, p.stock_movement.delta);
      if (!result) throw Error("SNOOP_STOCK_DRAFT_UNAVAILABLE");
      if (result === "multiple") searchOutcome = "multiple";
      if (options.verifyNavigation && list.snapshot)
        await awaitVoicePatchApplied(
          list.snapshot,
          {
            preview: result === "multiple" ? "multiple" : "prepared",
          },
          valid,
        );
    }
  }
  if (p.intent === "cash_draft") {
    const page = await port("cash.page");
    if (!page.open) throw Error("SNOOP_FORM_UNAVAILABLE");
    page.open("mine");
  }
  const kind =
    p.intent === "administrative_draft"
      ? "admin." + p.form!.kind
      : p.intent === "cash_draft"
        ? "cash"
        : p.intent === "member_edit"
          ? "member_edit"
          : p.intent === "member"
            ? "member"
            : p.intent === "product"
              ? "product"
              : p.intent === "category"
                ? "category"
                : null;
  if (kind) {
    const form = await port(
      kind.startsWith("admin.") ? kind : kind === "member_edit" ? "member.edit" : kind + ".form",
    );
    if (!valid()) throw Error("SNOOP_STALE_PROPOSAL");
    let forms = formOwners.get(options.last);
    if (!forms) {
      forms = new Map();
      formOwners.set(options.last, forms);
    }
    if (forms.get(kind) !== form) {
      options.last[kind] =
        kind.startsWith("admin.") || ["member_edit", "cash"].includes(kind)
          ? (form.baseline?.() ?? {})
          : kind === "product"
            ? {
                // Initial empty form values, NOT manually entered values.
                // A changed value is still protected by protectedVoicePatch.
                stock: "0",
                buy_price: "0.00",
                sell_price: "0.00",
                destination: "dispensario",
              }
            : {};
      forms.set(kind, form);
    }
    const patch = {
      ...(kind.startsWith("admin.")
        ? p.form!.fields
        : kind === "cash"
          ? (p.cash ?? {})
          : ["member", "member_edit"].includes(kind)
            ? p.member
            : p.product),
    } as Record<string, string>;
    // Government identifiers must not become available in the legacy Pilot
    // merely because the shared proposal schema now recognizes this field.
    if (
      kind === "member" &&
      (patch.dni_number !== undefined ||
        Object.keys(patch).some((k) => k.startsWith("avalador_"))) &&
      !options.verifyNavigation
    )
      throw Error("SNOOP_MEMBER_FIELD_DISABLED");
    const spoken=options.verifyNavigation&&kind==="member"?options.operatorWords??"":"";
    const positionCorrection=/\b(?:ultima|prima|última|primera|first|last)\s+(?:lettera|letra|letter)\b/iu.test(spoken.normalize("NFD").replace(/\p{M}/gu,""));
    const namedDot=/\b(?:punto|dot)\b.*\b(?:tra|fra|entre|between)\b/iu.test(spoken)
    if(positionCorrection && (p.surname_spelling||patch.last_name!==undefined)){
      const before=form.snapshot?.().last_name
      const corrected=before&&before===options.last.member?.last_name?correctSurnameLetter(spoken,before):null
      if(!corrected||Object.keys(patch).some(k=>k!=="last_name"))throw Error("SNOOP_SURNAME_SPELLING_UNCLEAR")
      patch.last_name=corrected
    } else if (p.surname_spelling) {
      // Gervis only: exact replacement, not a suffix appended by the model.
      // Only a field still owned by voice can be corrected; never overwrite
      // a surname the operator has since edited manually.
      if (
        !options.verifyNavigation ||
        kind !== "member" ||
        !form.snapshot ||
        Object.keys(patch).length !== 0
      )
        throw Error("SNOOP_SURNAME_SPELLING_UNCLEAR");
      const existing = form.snapshot().last_name;
      if (!options.last.member?.last_name || options.last.member.last_name !== existing)
        throw Error("SNOOP_SURNAME_SPELLING_UNCLEAR");
      patch.last_name = spelledSurname(p.surname_spelling.letters);
    }
    if(namedDot && (p.email_correction||patch.email!==undefined)){
      const before=form.snapshot?.().email
      const corrected=before&&before===options.last.member?.email?correctEmailDot(spoken,before):null
      if(!corrected||Object.keys(patch).some(k=>k!=="email"))throw Error("SNOOP_EMAIL_CORRECTION_UNCLEAR")
      patch.email=corrected
    } else if (p.email_correction) {
      // Only the Gervis phone-test pathway may use this narrow local edit.
      // Never replace a manually modified email or guess punctuation.
      if (
        !options.verifyNavigation ||
        kind !== "member" ||
        !form.snapshot ||
        Object.keys(patch).length !== 0
      )
        throw Error("SNOOP_EMAIL_CORRECTION_UNCLEAR");
      const currentEmail = form.snapshot().email;
      const voiceOwnedEmail = options.last.member?.email;
      if (!voiceOwnedEmail || voiceOwnedEmail !== currentEmail)
        throw Error("SNOOP_EMAIL_CORRECTION_UNCLEAR");
      patch.email = removeSingleLocalEmailDot(currentEmail);
    }
    if (kind === "admin.membership_fee" && patch.price !== undefined) {
      const cents = parseCashCents(patch.price);
      if (cents === null) throw Error("SNOOP_INVALID_AMOUNT");
      patch.price = String(cents / 100);
    }
    if (!form.snapshot) throw Error("SNOOP_FORM_UNAVAILABLE");
    // Generic Gervis contract: the mounted form is the source of truth
    // for currently enabled fields, independent of hardcoded prompt claims.
    const capabilities = options.verifyNavigation ? form.fieldCapabilities?.() : undefined;
    const next = protectedVoicePatch(
      form.snapshot(),
      options.last[kind] ?? {},
      patch,
      capabilities,
    );
    // Conditional fields are evaluated only against changes that actually may be applied.
    if (options.verifyNavigation && form.fieldCapabilities)
      assertWritableVoiceFields(patch, form.fieldCapabilities(next.applied));
    skipped = next.skipped;
    if (Object.keys(next.applied).length) {
      if (!form.patch) throw Error("SNOOP_FORM_UNAVAILABLE");
      form.patch(next.applied);
      if (options.verifyNavigation)
        await awaitVoicePatchApplied(
          form.snapshot,
          next.applied,
          valid,
          1500,
          form.fieldCapabilities?.(next.applied),
        );
      applied = Object.keys(next.applied);
      if(options.verifyNavigation&&valid())form.reveal?.(applied);
      const observed = options.verifyNavigation ? form.snapshot() : next.applied;
      options.last[kind] = {
        ...options.last[kind],
        ...Object.fromEntries(applied.map((key) => [key, observed[key]])),
      };
    }
  }
  if (p.intent === "member_section") {
    const member = await port("member.sections");
    if (!member.open) throw Error("SNOOP_FORM_UNAVAILABLE");
    member.open(p.query!);
  }
  if (p.intent === "search" && p.target === "members") {
    const search = await port("members.search");
    if (!search.search) throw Error("SNOOP_FORM_UNAVAILABLE");
    if (options.verifyNavigation) {
      const result = await search.search(p.query ?? "");
      if (result === "not_found") throw Error("SNOOP_MEMBER_NOT_FOUND");
      if (result !== "multiple" && result !== "opened")
        throw Error("SNOOP_MEMBER_SEARCH_UNAVAILABLE");
      if (result === "opened") {
        await applicationPorts.wait(
          options.owner ?? "",
          "member.sections",
          () => options.current() && (options.path() === to || isMemberCardPath(options.path())),
        );
        if (!options.current() || !isMemberCardPath(options.path()))
          throw Error("SNOOP_MEMBER_SEARCH_UNAVAILABLE");
      }
      searchOutcome = result;
    } else void search.search(p.query ?? "");
  }
  if (p.target === "cash_report") {
    if (options.reportDay !== undefined && !calendarDate(options.reportDay))
      throw Error("SNOOP_INVALID_REPORT_DAY");
    const cash = await port("cash.page");
    if (!cash.open) throw Error("SNOOP_FORM_UNAVAILABLE");
    cash.open("report", options.reportDay);
  }
  return { proposal: p, skipped, applied, searchOutcome };
}
