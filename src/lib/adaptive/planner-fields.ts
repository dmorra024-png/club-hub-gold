import {
  dictatedAmount,
  ambiguousQuantity,
  dictatedIdentifier,
  dictatedEmail,
} from "../gervis-snoop/dictated-values.ts";
import { dictatedDate } from "../gervis-snoop/dictated-date.ts";
import { voiceInteger } from "../voice-numbers.ts";
import { isAdult, madridToday } from "../member-administration.ts";
import type { TurnState } from "./planner.ts";

export function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase().trim();
}

// Code digits take precedence over cardinal numbers. Grouping a spoken prefix
// must never discard leading zeroes, including in an international phone number.
export function memberNumber(raw: string): string | undefined {
  const digits = dictatedIdentifier(raw, "digits");
  if (/^\d{1,20}$/.test(digits)) return digits;
  const parts = fold(raw).split(" ");
  let zeros = "";
  while (["zero", "cero", "0"].includes(parts[0])) {
    zeros += "0";
    parts.shift();
  }
  const n = voiceInteger(parts.join(" "));
  if (n !== null && (zeros + n).length <= 20) return zeros + n;
}

const fieldPatterns = [
  ["first_name", /^(?:(?:his|her|the|il|el|su) )?(?:first name|nome|nombre) /i],
  ["last_name", /^(?:(?:his|her|the|il|el|su) )?(?:last name|surname|cognome|apellidos?) /i],
  ["phone", /^(?:phone(?: number)?|tel[eé]fono|cellulare|m[oó]vil) /i],
  ["dni_number", /^(?:dni|nie|documento?|passport) /i],
  ["city", /^(?:(?:la|su|her|his) )?(?:city|ciudad|citt[aà]|vive (?:a|en)|lives in) /i],
  ["address", /^(?:l['’]|la |his |her )?(?:address|indirizzo|direcci[oó]n) /i],
  ["postal_code", /^(?:el |il )?(?:c[oó]digo postal|codice postale|postal code|cap|zip code) /i],
  [
    "birth_date",
    /^(?:[èe] |es |was )?(?:nat[oa]|nacid[oa]|born|birth date|date of birth|data di nascita|fecha de nacimiento) (?:(?:il|el|on) )?/i,
  ],
  ["email", /^(?:e-?mail|correo(?: electr[oó]nico)?|mail) /i],
  [
    "avalador_member_number",
    /^(?:avalador|garante|sponsor|presentato dal socio|viene presentato dal socio) (?:(?:numero|number|número) )?/i,
  ],
  ["plan_name", /^(?:quota|cuota|membership plan) /i],
] as const;
const person = /^[\p{L}]+(?:[-'’ ][\p{L}]+){0,4}$/u;
function normalizeName(raw: string) {
  let value = raw.replace(/\s+(?:guion|gui[oó]n|trattino|hyphen)\s+/gi, "-");
  if (/^\p{L}(?: \p{L}){1,39}$/u.test(value))
    value = value[0].toLocaleUpperCase() + value.slice(1).replaceAll(" ", "").toLocaleLowerCase();
  if (
    person.test(value) &&
    !/\b(?:and|then|poi|anche|tambien|y|e|no|non|not|perdon|anzi|actually|email|surname|cognome|nome|birth|born|apellido|telefono|salva|save|guarda|paga|pay)\b/i.test(
      fold(value),
    )
  )
    return value;
}
function memberValue(key: string, text: string, now: Date) {
  const value = text.replace(/^(?:es|è|is|son|[eé]) /i, "").trim();
  if (!value) return;
  switch (key) {
    case "first_name":
    case "last_name":
      return normalizeName(value);
    case "email": {
      const email = dictatedEmail(value);
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
    }
    case "phone": {
      const p = /^(?:más|mas|più|piu|plus|\+) (.+?), (.+)$/i.exec(value);
      const id = p
        ? "+" + (memberNumber(p[1]) ?? "?") + dictatedIdentifier(p[2], "digits")
        : dictatedIdentifier(value, "phone");
      return /^\+?\d{6,15}$/.test(id) ? id : undefined;
    }
    case "dni_number": {
      const doc = dictatedIdentifier(value, "dni_number").toUpperCase();
      return /^(?:[0-9]{8}|[XYZ][0-9]{7})[A-Z]$/.test(doc) ? doc : undefined;
    }
    case "postal_code":
      return memberNumber(value);
    case "avalador_member_number":
      return memberNumber(value);
    case "birth_date": {
      const date = dictatedDate(
        value.replace(/(?:del? )?\w+, (?:anzi|mejor|perdón) (?:del? )?(\d{4})$/i, "$1"),
      );
      return date && isAdult(date, madridToday(now)) ? date : undefined;
    }
    case "city":
      return normalizeName(value);
    case "address": {
      // Only conventional street forms and explicit unit markers. Never turn
      // named places (for instance "Dos Hermanas") into house numbers.
      if (value.length > 160 || /;| (?:and|e|y|poi|then|luego) /i.test(value)) return;
      const parts = value.split(", ");
      if (
        parts
          .slice(1)
          .some(
            (part) =>
              !/^(?:piso|piano|scala|int\.?|interno|puerta|floor|apt\.?|apartment) [\p{L}\d -]+$/iu.test(
                part,
              ),
          )
      )
        return;
      return parts
        .map((part, index) => {
          const pieces = part.split(" ");
          if (index === 0 && !/^(?:via|viale|piazza|corso|calle|avenida|plaza)$/i.test(pieces[0]))
            return part;
          if (index === 0 && /^(?:via|viale|piazza|corso)$/.test(pieces[0]))
            pieces[0] = pieces[0][0].toUpperCase() + pieces[0].slice(1);
          const start = index === 0 ? 2 : 1;
          for (let i = start; i < pieces.length; i++) {
            const n = voiceInteger(pieces.slice(i).join(" "));
            if (n !== null && !/^\d+$/.test(pieces[i])) return [...pieces.slice(0, i), n].join(" ");
          }
          return pieces.join(" ");
        })
        .join(", ");
    }
    case "plan_name":
      return !/[,;]|(?: e | y | and | poi | then | luego )/i.test(value) && value.length <= 120
        ? value
        : undefined;
  }
}

// Work exclusively with the requested fields. The browser checks that the
// draft is still voice-owned and editable; no value is copied into TurnState.
export function memberPatch(
  text: string,
  state: TurnState,
  now: Date,
): Record<string, string> | undefined {
  let raw = text.replace(/^(?:no,? |completa col |pon |put down |apunta )/i, "");
  raw = raw
    .replace(
      /^(?:his|her|su|il|el|la|è|es|was) (?=(?:cognome|nome|nombre|apellidos?|first name|last name|surname|birth date|nat[oa]|nacid[oa]|born|citt[aà]|ciudad|city|email|tel[eé]fono) )/i,
      "",
    )
    .replace(
      /^(?:put|add|use) (.+?) as (?:the |her |his )?(first name|last name|surname|city)(?: and leave the phone empty)?$/i,
      "$2 $1",
    )
    .replace(/, (?:con ap[oó]strofo|one letter at a time)$/i, "")
    .replace(/^(.+) [èe] il cognome$/i, "cognome $1")
    .replace(/^(.+) as (?:his |her )?city$/i, "city $1");
  const correction =
    /^(?:anzi|era|perdona,? era|perd[oó]n,? era|actually|replace it with|cambialo in|sostituiscilo con|cámbialo por) (.+)$/i.exec(
      raw,
    );
  if (correction && state.lastField) {
    const value = memberValue(state.lastField, correction[1].replace(/, no \p{L}$/iu, ""), now);
    if (value) return { [state.lastField]: value };
    return;
  }
  const result: Record<string, string> = {};
  // Segment only at an explicit field boundary. Names, places and e-mail
  // addresses cannot consume an unmatched trailing instruction.
  const clauses = raw.split(
    /(?:[,;] | (?:e |y |and )?)(?:(?:il|la|el|su|his|her) )?(?=(?:cognome|nome|nombre|apellidos?|first name|last name|surname|birth date|nat[oa]|nacid[oa]|born|vive|lives in|citt[aà]|ciudad|city|email|tel[eé]fono|garante|avalador|sponsor|viene presentato dal socio|dni|nie) )/i,
  );
  for (const clause of clauses) {
    const piece = clause.trim().replace(/[,;]$/, "");
    const named =
      /^(?:si chiama|se llama|his name is|her name is|their name is|iscrivi|registra|register) (.+)$/i.exec(
        piece,
      );
    if (named) {
      const value = normalizeName(named[1]);
      if (!value) return;
      const [first, ...rest] = value.split(" ");
      result.first_name = first;
      if (rest.length) result.last_name = rest.join(" ");
      continue;
    }
    const pair = fieldPatterns.find(([, p]) => p.test(piece));
    if (!pair) return;
    const [key, re] = pair;
    const value = memberValue(key, piece.replace(re, ""), now);
    if (!value) return;
    result[key] = value;
  }
  return Object.keys(result).length ? result : undefined;
}

export function productPatch(text: string) {
  const name =
    /^(?:(?:il prodotto|el producto|the product) )?(?:si chiama|se llama|is called|name|nome|nombre|call this product) (.+)$/i.exec(
      text,
    );
  if (
    name &&
    /^[\p{L}\d'-]+(?: [\p{L}\d'-]+){0,5}$/u.test(name[1]) &&
    !/\b(and|e|y|price|prezzo|precio|stock|cost|categoria)\b/i.test(name[1])
  )
    return { name: name[1] };
  const m =
    /^(?:(?:set|imposta|pon) )?(prezzo(?: di (?:vendita|acquisto))?|precio(?: de (?:venta|compra))?|(?:sell |buy |sale |purchase )?price|stock|quantit[aà]|cantidad|quantity) (?:(?:to|a|is|è|es) )?(.+)$/i.exec(
      text,
    );
  if (!m) return;
  const key = /stock|quantit|cantidad/i.test(m[1])
    ? "stock"
    : /acquisto|compra|buy|purchase/i.test(m[1])
      ? "buy_price"
      : "sell_price";
  const amount = dictatedAmount(m[2], key !== "stock", false, {
    quantity: key === "stock",
    utterance: text,
  });
  return amount && (key !== "stock" || !ambiguousQuantity(amount, text))
    ? { [key]: amount }
    : undefined;
}
