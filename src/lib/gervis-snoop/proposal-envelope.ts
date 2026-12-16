import {
  ConversationProposal,
  memberFields,
  productFields,
  cashDraftFields,
} from "../snoop-conversation.ts";
import { dictatedAmount, dictatedEmail, dictatedIdentifier } from "./dictated-values.ts";
import { calendarDate } from "../member-administration.ts";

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

/** Unambiguous decimals only: no rounding, unit conversion, exponent or grouping. */
function decimal(value: unknown, money = false, signed = false): unknown {
  if (typeof value !== "string" && typeof value !== "number") return value;
  if (typeof value === "number" && !Number.isFinite(value)) return value;
  let v = String(value).trim().replace(/^−/u, "-");
  if (money)
    v = v
      .replace(/\s*(?:€|eur|euros?)$/iu, "")
      .replace(/^€\s*/u, "")
      .trim();
  const pattern = signed ? /^[+-]?\d{1,9}(?:[.,]\d{1,2})?$/ : /^\d{1,9}(?:[.,]\d{1,2})?$/;
  return pattern.test(v) ? v.replace(",", ".") : (dictatedAmount(v, money, signed) ?? value);
}
function patchFields(value: unknown, kind: string): unknown {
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
    else if (kind === "member" && key === "phone" && typeof v === "string" && /[a-z]/i.test(v))
      out[key] = dictatedIdentifier(v, key);
    else if (kind === "member" && key === "email" && typeof v === "string")
      out[key] = dictatedEmail(v);
    else if (kind === "member" && key === "birth_date" && typeof v === "string")
      out[key] = calendarDate(v) ?? v;
    else if (kind === "product" && key === "stock") out[key] = decimal(v);
    else if (kind === "stock_movement" && key === "delta") out[key] = decimal(v, false, true);
    else if (
      ["product", "cash", "administrative"].includes(kind) &&
      ["buy_price", "sell_price", "opening_cash", "closing_cash", "amount", "price"].includes(key)
    )
      out[key] = decimal(v, true);
    else if (kind === "administrative" && ["duration_days", "percentage"].includes(key))
      out[key] = decimal(v);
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
export function normalizeGervisProposal(value: unknown): unknown {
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
    member: patchFields(raw.member ?? {}, "member"),
    product: patchFields(raw.product ?? {}, "product"),
    query:
      raw.query === "" && !["search", "member_section"].includes(String(raw.intent))
        ? null
        : (raw.query ?? null),
    declined: raw.declined ?? [],
    question: raw.question ?? "",
    asking: raw.asking ?? null,
  };
  for (const key of ["cash", "stock_movement"])
    if (raw[key] !== undefined) result[key] = patchFields(raw[key], key);
  if (object(raw.form))
    result.form = { ...raw.form, fields: patchFields(raw.form.fields, "administrative") };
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
  if (p.product.stock && !/^\d{1,9}(?:[.,]\d{1,2})?$/.test(p.product.stock))
    return [{ field: "product.stock", code: "two_decimal_places_required" }];
  // Check literal evidence when ASR provides exactly one email token.
  // Never invent an address or claim that ASR itself is infallible.
  if (p.member.email) {
    const matches = utterance.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
    if (new Set(matches.map((m) => m.toLowerCase())).size > 1)
      return [{ field: "member.email", code: "ambiguous_identifier" }];
    if (matches[0] && matches[0].toLowerCase() !== p.member.email.toLowerCase())
      return [{ field: "member.email", code: "literal_transcript_mismatch" }];
  }
  if (p.member.dni_number) {
    const ids = new Set(
      utterance
        .toUpperCase()
        .match(/\b(?:[XYZ]\d{7}|\d{8})[ -]?[A-Z]\b/g)
        ?.map((id) => id.replace(/[ -]/g, "")),
    );
    if (ids.size > 1) return [{ field: "member.dni_number", code: "ambiguous_identifier" }];
    if (ids.size && !ids.has(p.member.dni_number))
      return [{ field: "member.dni_number", code: "literal_transcript_mismatch" }];
  }
  return [];
}
