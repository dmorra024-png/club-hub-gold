import {
  ConversationProposal,
  type ConversationProposalValue,
  memberFields,
  productFields,
  cashDraftFields,
} from "../snoop-conversation.ts";
import {
  ambiguousQuantity,
  dictatedAmount,
  dictatedEmail,
  dictatedIdentifier,
} from "./dictated-values.ts";
import {dictatedDate} from "./dictated-date.ts";
import {voiceInteger} from "../voice-numbers.ts";

/** One semantic transport adapter for all Gervis drafts. Only unambiguous
 * representation changes; never guess values, identities, units or permissions.
 * Unknown keys remain invalid and strict schemas remain authoritative. */
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const intents = new Set([
  "member",
  "navigate",
  "stock_draft",
  "cash_draft",
  "administrative_draft",
  "search",
  "member_edit",
  "member_section",
  "category",
  "product",
  "clarify",
  "review",
  "stop",
]);
const keys = new Set([
  "intent",
  "target",
  "member",
  "product",
  "stock_movement",
  "query",
  "cash",
  "form",
  "email_correction",
  "surname_spelling",
  "declined",
  "question",
  "asking",
]);
const fields = new Set([
  "member",
  "product",
  "stock_movement",
  "cash",
  "form",
  "fields",
  "intent",
  "target",
  "query",
  "declined",
  "question",
  "asking",
  "email_correction",
  "surname_spelling",
  "letters",
  "first_name",
  "last_name",
  "birth_date",
  "city",
  "phone",
  "dni_number",
  "email",
  "address",
  "postal_code",
  "plan_name",
  "name",
  "category",
  "stock",
  "buy_price",
  "sell_price",
  "destination",
  "strain",
  "delta",
  "opening_cash",
  "avalador_first_name",
  "avalador_last_name",
  "avalador_member_number",
  "closing_cash",
  "notes",
  "kind",
  "duration_days",
  "price",
  "percentage",
  "valid_from",
  "valid_until",
  "discount_name",
  "amount",
]);

/** Preserve the original value on failure so the strict schema rejects it. */
function decimal(
  value: unknown,
  kind: "money" | "stock" | "delta" | "percentage" | "days",
  utterance: string,
): unknown {
  if (typeof value !== "string" && typeof value !== "number") return value;
  const quantity = kind === "stock" || kind === "delta";
  const amount = dictatedAmount(String(value), kind === "money", kind === "delta", {
    quantity,
    percentage: kind === "percentage",
    utterance,
  });
  if (amount === null || (quantity && ambiguousQuantity(amount, utterance))) return value;
  return amount;
}
function patchFields(value: unknown, kind: string, utterance: string): unknown {
  if (!object(value)) return value;
  const out = { ...value };
  const known =
    kind === "member"
      ? memberFields.shape
      : kind === "product"
        ? productFields.shape
        : kind === "cash"
          ? cashDraftFields.shape
          : null;
  // Provider JSON may serialize omitted optional fields as null/empty.
  // Omission is NEVER a clear or a default. Only discard known placeholders
  // alongside actual data; unknown keys and explicit malformed values survive.
  const hasData = Object.entries(out).some(
    ([k, v]) =>
      known &&
      Object.hasOwn(known, k) &&
      v !== null &&
      v !== undefined &&
      !(typeof v === "string" && !v.trim()),
  );
  for (const [key, v] of Object.entries(out)) {
    if (
      known &&
      Object.hasOwn(known, key) &&
      (v === null || (hasData && typeof v === "string" && !v.trim()))
    ) {
      delete out[key];
      continue;
    }
    if (kind === "member" && key === "dni_number" && typeof v === "string")
      out[key] = dictatedIdentifier(v, key).trim().toUpperCase().replace(/[\s-]/gu, "");
    else if (kind === "member" && key === "phone" && typeof v === "string")
      out[key] = dictatedIdentifier(v, key);
    else if (
      kind === "member" &&
      ["avalador_member_number", "postal_code"].includes(key) &&
      typeof v === "string"
    )
    {
      const identifier=dictatedIdentifier(v,"digits");
      // A sequence of digits (including leading zeroes) always wins over a cardinal.
      const cardinal=key==="avalador_member_number"&&!/\d/.test(identifier)?voiceInteger(v):null;
      out[key]=cardinal===null?identifier:String(cardinal);
    }
    else if (
      ["member", "administrative"].includes(kind) &&
      key === "email" &&
      typeof v === "string"
    )
      out[key] = dictatedEmail(v);
    else if (kind === "member" && key === "birth_date" && typeof v === "string")
      out[key] = dictatedDate(v) ?? v;
    else if (kind === "product" && key === "stock") out[key] = decimal(v, "stock", utterance);
    else if (kind === "stock_movement" && key === "delta")
      out[key] = decimal(v, "delta", utterance);
    else if (
      ["product", "cash", "administrative"].includes(kind) &&
      ["buy_price", "sell_price", "opening_cash", "closing_cash", "amount", "price"].includes(key)
    )
      out[key] = decimal(v, "money", utterance);
    else if (kind === "administrative" && ["duration_days", "percentage"].includes(key))
      out[key] = decimal(v, key === "percentage" ? "percentage" : "days", utterance);
    else if (
      kind === "product" &&
      typeof v === "string" &&
      ["destination", "strain"].includes(key)
    ) {
      const field = v.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
      out[key] =
        key === "destination" && ["warehouse", "magazzino"].includes(field)
          ? "almacen"
          : key === "destination" && field === "dispensary"
            ? "dispensario"
            : key === "strain" && ["hybrid", "ibrida"].includes(field)
              ? "hibrida"
              : field;
    }
  }
  return out;
}
export function normalizeGervisProposal(value: unknown, utterance = ""): unknown {
  if (
    !object(value) ||
    !intents.has(String(value.intent)) ||
    Object.keys(value).some((key) => !keys.has(key)) ||
    !Object.hasOwn(value, "target")
  )
    return value;
  const raw = { ...value };
  for (const key of [
    "member",
    "product",
    "stock_movement",
    "cash",
    "form",
    "email_correction",
    "surname_spelling",
  ])
    if (raw[key] === null) delete raw[key];
  if (raw.declined === null) delete raw.declined;
  if (raw.question === null) delete raw.question;
  for (const key of ["member", "product", "stock_movement", "cash", "form"])
    if (raw[key] !== undefined && !object(raw[key])) return value;
  if (raw.query !== undefined && raw.query !== null && typeof raw.query !== "string") return value;
  if (raw.declined !== undefined && !Array.isArray(raw.declined)) return value;
  if (raw.question !== undefined && typeof raw.question !== "string") return value;
  if (raw.asking !== undefined && raw.asking !== null && typeof raw.asking !== "string")
    return value;
  const result: Record<string, unknown> = {
    ...raw,
    member: patchFields(raw.member ?? {}, "member", utterance),
    product: patchFields(raw.product ?? {}, "product", utterance),
    query:
      raw.query === "" && !["search", "member_section"].includes(String(raw.intent))
        ? null
        : (raw.query ?? null),
    declined: raw.declined ?? [],
    question: raw.question ?? "",
    asking: raw.asking ?? null,
  };
  for (const key of ["cash", "stock_movement"])
    if (raw[key] !== undefined) result[key] = patchFields(raw[key], key, utterance);
  if (object(raw.form))
    result.form = {
      ...raw.form,
      fields: patchFields(raw.form.fields, "administrative", utterance),
    };
  // This is conversation bookkeeping, not a form patch.
  if (
    typeof result.asking === "string" &&
    [
      "email",
      "dni_number",
      "address",
      "postal_code",
      "plan_name",
      "name",
      "category",
      "stock",
      "buy_price",
      "sell_price",
      "destination",
      "strain",
      "avalador",
      "avalador_first_name",
      "avalador_last_name",
      "avalador_member_number",
    ].includes(result.asking)
  )
    result.asking = "other";
  return result;
}

/** When a reply is itself one exact number, the model may reformat it but
 * cannot scale it, round it, choose one of two alternatives or reverse its sign.
 * Compound commands and field selection remain the semantic tool's responsibility. */
function amountProblem(p: ConversationProposalValue, utterance: string) {
  const amounts = [
    ["product.stock", p.product.stock],
    ["product.buy_price", p.product.buy_price],
    ["product.sell_price", p.product.sell_price],
    ["stock_movement.delta", p.stock_movement?.delta],
    ["cash.opening_cash", p.cash?.opening_cash],
    ["cash.closing_cash", p.cash?.closing_cash],
    ["form.fields.percentage", p.form?.fields.percentage],
    ["form.fields.amount", p.form?.fields.amount],
    ["form.fields.price", p.form?.fields.price],
    ["form.fields.duration_days", p.form?.fields.duration_days],
  ].filter(([, value]) => value !== undefined);
  if (!utterance || amounts.length !== 1) return null;
  const [field, value] = amounts[0] as [string, string];
  const signed = field === "stock_movement.delta";
  const quantity = signed || field === "product.stock";
  const percentage = field === "form.fields.percentage";
  const money = !quantity && !percentage && field !== "form.fields.duration_days";
  const source = utterance.trim().replace(/[.!]$/, "");
  const values = source
    .split(/ (?:or|o|oppure) /i)
    .map((raw) => dictatedAmount(raw, money, signed, { quantity, percentage, utterance: source }));
  if (values.length > 1) {
    return values.every((v) => v !== null) ? { field, code: "ambiguous_amount" } : null;
  }
  const exact = values[0];
  if (exact === null) {
    if (/^[€+−-]?\s*\d[\d.,]*(?:\s*(?:€|eur|euros?|%|kg|g))?$/i.test(source))
      return { field, code: "ambiguous_amount" };
    return null;
  }
  if (quantity && ambiguousQuantity(exact, source)) return { field, code: "ambiguous_quantity" };
  const canonical = (s: string) => {
    const [whole, fraction = ""] = s.replace(/^\+/, "").split(/[.,]/);
    return whole.replace(/^(-?)0+(?=\d)/, "$1") + "." + fraction.padEnd(3, "0");
  };
  return canonical(exact) === canonical(value)
    ? null
    : { field, code: "literal_transcript_mismatch" };
}

/** Check isolated identifiers and labelled replies. Do not treat other numbers
 * in a compound member request (birth year, postal code etc.) as a phone. */
function identifierEvidence(utterance: string, kind: "phone" | "dni_number") {
  const label =
    kind === "phone"
      ? /^(?:phone(?: number)?|tel[eé]fono|cellulare|m[oó]vil)[: ]+/i
      : /^(?:dni|nie)[: ]+/i;
  const valid = kind === "phone" ? /^\+?\d{6,24}$/ : /^(?:[XYZ]\d{7}|\d{8})[A-Z]$/;
  const values = new Set<string>();
  for (const part of utterance.trim().split(/ (?:or|o|oppure) |[,;]/i)) {
    const raw = part.trim().replace(label, "").replace(/[.!]$/, "");
    const id = dictatedIdentifier(raw, kind).toUpperCase();
    if (valid.test(id)) values.add(id);
  }
  return values;
}

/** Bounded field names and machine error codes only, never entered values. */
export function gervisProposalProblems(normalized: unknown, utterance = "") {
  const parsed = ConversationProposal.safeParse(normalized);
  if (!parsed.success) {
    // Whitelist internal validation messages. Never expose raw values or unknown keys.
    const semantic: Record<string, { field: string; code: string }> = {
      "Wrong product target": { field: "target", code: "product_requires_product_create" },
      "Wrong product intent": { field: "intent", code: "product_fields_require_product_intent" },
      "Wrong member target": { field: "target", code: "member_requires_member_create" },
      "Wrong member intent": { field: "intent", code: "member_fields_require_member_intent" },
      "Wrong category target": { field: "target", code: "category_requires_categories" },
      "Unsupported category patch": { field: "product", code: "category_accepts_name_only" },
      "Wrong query intent": { field: "query", code: "query_only_for_search_or_member_section" },
      "Empty member patch": { field: "member", code: "empty_field" },
      "Empty product patch": { field: "product", code: "empty_field" },
      "Invalid stock preview": { field: "stock_movement", code: "invalid_stock_preview" },
      "Missing destination": { field: "target", code: "missing_destination" },
      "Invalid phone": { field: "member.phone", code: "invalid_phone" },
      "Invalid birth date": { field: "member.birth_date", code: "invalid_birth_date" },
    };
    return parsed.error.issues.slice(0, 8).map((issue) =>
      Object.hasOwn(semantic, issue.message)
        ? semantic[issue.message]
        : {
            field:
              issue.path.filter((p) => typeof p === "string" && fields.has(p)).join(".") ||
              "proposal",
            code: issue.code as string,
          },
    );
  }
  const p = parsed.data;
  if (p.product.stock && ambiguousQuantity(p.product.stock, utterance))
    return [{ field: "product.stock", code: "two_decimal_places_required" }];
  if (p.stock_movement && ambiguousQuantity(p.stock_movement.delta, utterance))
    return [{ field: "stock_movement.delta", code: "ambiguous_quantity" }];
  if (p.member.phone && !/^\+?\d{6,24}$/.test(p.member.phone))
    return [{ field: "member.phone", code: "invalid_phone" }];
  if (p.member.phone) {
    const phones = identifierEvidence(utterance, "phone");
    if (phones.size > 1) return [{ field: "member.phone", code: "ambiguous_identifier" }];
    if (phones.size && !phones.has(p.member.phone))
      return [{ field: "member.phone", code: "literal_transcript_mismatch" }];
  }
  const amount = amountProblem(p, utterance);
  if (amount) return [amount];
  // Check literal evidence when ASR provides exactly one email token.
  // Never invent an address or claim that ASR itself is infallible.
  const email =
    p.member.email ?? (p.form?.kind === "collaborator_invite" ? p.form.fields.email : undefined);
  if (email) {
    const field = p.member.email ? "member.email" : "form.fields.email";
    // Whitespace between separately spoken mailbox tokens is not a dot.
    // Only join an explicitly introduced address, never surrounding prose.
    const spoken = utterance.match(/\b(?:e-?mail|correo(?: electrónico)?|mail)\b(?:\s+(?:è|is|es))?[\s:,]+([^,;!?\n]+)/iu)?.[1];
    const evidence = utterance.includes("@") ? utterance :
      spoken && /\b(?:arroba|chiocciola|at)\b/i.test(spoken) && !/\b(?:oppure|or|o)\b/i.test(spoken)
        ? dictatedEmail(spoken).replace(/\s+/g,"")
        : dictatedEmail(utterance);
    const matches =
      evidence.match(
        /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      ) ?? [];
    if (new Set(matches.map((m) => m.toLowerCase())).size > 1)
      return [{ field, code: "ambiguous_identifier" }];
    if (matches[0] && matches[0].toLowerCase() !== email.toLowerCase())
      return [{ field, code: "literal_transcript_mismatch" }];
  }
  if (p.member.dni_number) {
    const ids = identifierEvidence(utterance, "dni_number");
    for (const id of utterance.toUpperCase().match(/\b(?:[XYZ]\d{7}|\d{8})[ -]?[A-Z]\b/g) ?? [])
      ids.add(id.replace(/[ -]/g, ""));
    if (ids.size > 1) return [{ field: "member.dni_number", code: "ambiguous_identifier" }];
    if (ids.size && !ids.has(p.member.dni_number))
      return [{ field: "member.dni_number", code: "literal_transcript_mismatch" }];
  }
  return [];
}
