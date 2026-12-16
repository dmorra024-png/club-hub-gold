import { voiceInteger } from "../voice-numbers.ts";

const normalize = (raw: string) =>
  raw.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");

const digits = new Map(
  [
    "zero cero",
    "one uno una un",
    "two due dos",
    "three tre tres",
    "four quattro cuatro",
    "five cinque cinco",
    "six sei seis",
    "seven sette siete",
    "eight otto ocho",
    "nine nove nueve",
  ].flatMap((set, i) => set.split(" ").map((word) => [word, String(i)] as const)),
);

function digit(word: string) {
  return /^\d$/.test(word) ? word : digits.get(word);
}

const english = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function underHundred(text: string) {
  const small = english.indexOf(text);
  if (small >= 0) return small;
  const [ten, one, extra] = text.split(/[ -]/);
  const index = tens.indexOf(ten);
  if (index < 2 || extra !== undefined) return null;
  if (one === undefined) return index * 10;
  const units = english.indexOf(one);
  return units > 0 && units < 10 ? index * 10 + units : null;
}

function integer(text: string) {
  if (/^\d{1,9}$/.test(text)) return Number(text);
  const hundreds = /^([a-z]+) hundred(?: (?:and )?(.+))?$/.exec(text);
  if (hundreds) {
    const n = english.indexOf(hundreds[1]);
    const rest = hundreds[2] ? underHundred(hundreds[2]) : 0;
    return n >= 1 && n <= 9 && rest !== null ? n * 100 + rest : null;
  }
  const en = underHundred(text);
  if (en !== null) return en;
  // Conjunctions alone, mixed digit strings and repeated zeroes must not
  // become a guessed amount when the legacy IT/ES integer parser is used.
  if (
    !/^[a-z]+(?: [a-z]+)*$/.test(text) ||
    /^(?:e|y)\b|\b(?:e|y)$|\b(?:e|y) (?:e|y)\b| (?:zero|cero)\b/.test(text)
  )
    return null;
  return voiceInteger(text);
}

/** Convert a single dictated field, never an arbitrary sentence. Preserve
 * decimal digits exactly and distinguish "point five" from "five cents". */
export function dictatedAmount(raw: string, money: boolean, signed: boolean) {
  if (raw.length > 120) return null;
  let text = normalize(raw);
  const sign = /^(minus|meno|menos|plus|mas|piu) /.exec(text);
  const prefix = sign ? (/^(minus|meno|menos)$/.test(sign[1]) ? "-" : "+") : "";
  if (sign) {
    if (!signed) return null;
    text = text.slice(sign[0].length);
  }
  const cents =
    money && /^(.+?) euros? (?:con|e|y|and) (.+?)(?: centimos?| centesim[oi]| cents?)?$/.exec(text);
  const parts = cents ? cents.slice(1) : text.split(/ (?:point|coma|virgola|punto) /);
  if (parts.length > 2 || !parts[0]) return null;
  const whole = integer(parts[0]);
  if (whole === null) return null;
  if (parts.length === 1) return prefix + whole;
  const fraction = parts[1];
  const sequence = fraction.split(" ").map(digit);
  let tail: string;
  if (/^\d{1,2}$/.test(fraction)) tail = fraction;
  else if (sequence.every((d) => d !== undefined)) tail = sequence.join("");
  else {
    const n = integer(fraction);
    if (n === null) return null;
    tail = String(n);
  }
  if (!/^\d{1,2}$/.test(tail) || /^\d{3,}$/.test(fraction)) return null;
  return prefix + whole + "." + (cents ? tail.padStart(2, "0") : tail);
}

/** Digit-by-digit transcription only. Do not lose leading zeros or invent
 * check letters. Existing field constraints still apply to the result. */
export function dictatedIdentifier(raw: string, kind: "dni_number" | "phone") {
  if (raw.length > 160) return raw;
  const words = normalize(raw).split(" ");
  const pieces = words.map((word, index) => {
    if (/^\d+$/.test(word)) return word;
    if (kind === "phone" && !index && /^(?:plus|piu|mas|\+)$/.test(word)) return "+";
    if (kind === "dni_number" && (!index || index === words.length - 1) && /^[a-z]$/.test(word))
      return word.toUpperCase();
    return digit(word);
  });
  return pieces.every((value) => value !== undefined) ? pieces.join("") : raw;
}

export function dictatedEmail(raw: string) {
  if (raw.length > 380) return raw;
  return raw
    .trim()
    .replace(/\s+(?:arroba|chiocciola|at|@)\s+/gi, "@")
    .replace(/\s+(?:punto|dot|\.)\s+/gi, ".")
    .replace(/\s+(?:guion bajo|trattino basso|underscore)\s+/gi, "_")
    .replace(/\s+(?:guion|trattino|hyphen)\s+/gi, "-");
}
