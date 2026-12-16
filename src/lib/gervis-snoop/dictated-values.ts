import { voiceDigit, voiceFraction, voiceInteger } from "../voice-numbers.ts";
import { dictatedLetter } from "./surname-correction.ts";

const normalize = (raw: string) =>
  raw.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");

const decimalWord = / (?:point|coma|virgola|punto) /;
const gramUnit = /\s*(?:gramm[oi]|gramos?|grams?|gr|g)$/;
const currency = /^(?:€\s*|eur )|(?:\s*€| eur| euros?)$/;
const percent = /(?:\s*%| per cento| percento| por ciento| per cent| percent)$/;
const half = / (?:e mezz[oa]|y medi[oa]|and (?:a |one )?half)$/;

function whole(text: string) {
  return /^\d{1,9}$/.test(text) ? text : (voiceInteger(text)?.toString() ?? null);
}

/** A comma or a period alone is never a grouping hint. Require complete
 * thousands groups AND an explicit decimal, with currency or transcript evidence. */
function ungroup(text: string, utterance: string, explicitCurrency: boolean) {
  if (!explicitCurrency && !utterance.match(/\d[\d.,]*\d/g)?.includes(text)) return text;
  if (/^[1-9]\d{0,2}(?:\.\d{3}){1,2},\d{1,2}$/.test(text)) return text.replaceAll(".", "");
  if (/^[1-9]\d{0,2}(?:,\d{3}){1,2}\.\d{1,2}$/.test(text)) return text.replaceAll(",", "");
  return text;
}

type AmountOptions = { quantity?: boolean; percentage?: boolean; utterance?: string };

/** Return decimal euros/units exactly as expected by the existing draft forms.
 * The money boundary (parseCashCents) owns the only conversion to integer cents.
 * No rounding, floating-point arithmetic, unit changes or sentence extraction. */
export function dictatedAmount(
  raw: string,
  money: boolean,
  signed: boolean,
  options: AmountOptions = {},
) {
  if (raw.length > 120) return null;
  let text = normalize(raw).replace(/^−/, "-");
  const sign = /^(?:(minus|meno|menos|plus|mas|piu) |([+-]) ?)/.exec(text);
  let prefix = "";
  if (sign) {
    if (!signed) return null;
    prefix = /^(?:minus|meno|menos|-)$/.test(sign[1] ?? sign[2]) ? "-" : "+";
    text = text.slice(sign[0].length);
  }
  if (money) {
    const cents =
      /^(?:(.+?) euros? (?:con|e|y|and) )?(.+?) (?:centimos?|centesim[oi]|cents?)$/.exec(text) ??
      /^(.+?) euros? (?:con|e|y|and) (.+?)$/.exec(text);
    if (cents) {
      const euros = whole(cents[1] ?? "0");
      const tail = voiceFraction(cents[2], 2);
      return euros === null || tail === null ? null : euros + "." + tail.padStart(2, "0");
    }
    text = ungroup(text.replace(currency, ""), options.utterance ?? "", currency.test(text));
  }
  if (options.percentage) text = text.replace(percent, "");
  if (options.quantity) text = text.replace(gramUnit, "");
  if (half.test(text)) {
    const value = whole(text.replace(half, ""));
    return value === null ? null : prefix + value + ".5";
  }
  const precision = options.quantity ? 3 : 2;
  const literal = /^(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(text);
  if (literal) {
    const tail = literal[2];
    if (!tail) return prefix + literal[1];
    if (tail.length > precision) return null;
    return prefix + literal[1] + "." + tail;
  }
  const parts = text.split(decimalWord);
  const integer = whole(parts[0]);
  if (parts.length > 2 || integer === null) return null;
  if (parts.length === 1) return prefix + integer;
  const tail = voiceFraction(parts[1], precision);
  return tail === null ? null : prefix + integer + "." + tail;
}

/** Positive values with a single three-digit group might be thousands.
 * An explicit spoken decimal or measured quantity can resolve that ambiguity. */
export function ambiguousQuantity(amount: string, utterance: string) {
  const literal = /^[+-]?([1-9]\d{0,2})[.,](\d{3})$/.exec(amount);
  if (!literal) return false;
  const text = normalize(utterance);
  for (const match of text.matchAll(
    /\b(\d{1,9})[.,](\d{3})\s*(?:gramm[oi]|gramos?|grams?|gr|g)\b/g,
  )) {
    if (match[1] === literal[1] && match[2] === literal[2]) return false;
  }
  const parts = text.split(decimalWord);
  if (parts.length === 2) {
    const left = parts[0].split(" ").slice(-6);
    const right = parts[1]
      .split(/[.!?,;]/, 1)[0]
      .replace(gramUnit, "")
      .split(" ")
      .slice(0, 6);
    const before = left.some((_, i) => whole(left.slice(i).join(" ")) === literal[1]);
    const after = right.some(
      (_, i) => voiceFraction(right.slice(0, i + 1).join(" "), 3) === literal[2],
    );
    if (before && after) return false;
  }
  return true;
}

/** Digit-by-digit transcription only. Do not lose leading zeros or invent
 * check letters. Existing field constraints still apply to the result. */
export function dictatedIdentifier(raw: string, kind: "dni_number" | "phone" | "digits") {
  if (raw.length > 160) return raw;
  let text = raw.trim().normalize("NFC").replace(/\s+/gu, " ");
  let prefix = "",
    suffix = "";
  if (kind === "phone") {
    const sign = /^(?:(?:plus|pi[uù]|m[aá]s) |\+ ?)/i.exec(text);
    if (sign) {
      prefix = "+";
      text = text.slice(sign[0].length);
    }
    if (/^\d[\d ()-]*\d$/.test(text)) return prefix + text.replace(/[ ()-]/g, "");
  }
  if (kind === "dni_number") {
    const letter = / (\p{L} (?:come|como|de|as in|for) \p{L}+)$/iu.exec(text);
    if (letter) {
      const check = dictatedLetter(letter[1]);
      if (!check) return raw;
      suffix = check.toUpperCase();
      text = text.slice(0, letter.index);
    }
    text = text.replace(/-/g, " ").trim().replace(/ +/g, " ");
  }
  const words = text.split(" ");
  const pieces = words.map((word, index) => {
    if (/^\d+$/.test(word)) return word;
    if (kind === "dni_number" && (!index || index === words.length - 1) && /^[a-z]$/i.test(word))
      return word.toUpperCase();
    return voiceDigit(word.toLowerCase());
  });
  return pieces.every((value) => value !== undefined) ? prefix + pieces.join("") + suffix : raw;
}

export function dictatedEmail(raw: string) {
  if (raw.length > 380) return raw;
  return raw
    .trim()
    .replace(/\s+(?:arroba|chiocciola|at)\s+/gi, "@")
    .replace(/\s+(?:punto|dot)\s+/gi, ".")
    .replace(/\s+(?:gui[oó]n bajo|trattino basso|underscore)\s+/gi, "_")
    .replace(/\s+(?:gui[oó]n|trattino|hyphen|dash)\s+/gi, "-")
    .replace(/\s+(?:pi[uù]|m[aá]s|plus)\s+/gi, "+")
    .replace(/\s*([@.+_-])\s*/g, "$1");
}
