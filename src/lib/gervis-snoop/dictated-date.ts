import { calendarDate, spokenAdministrativeDate } from "../member-administration.ts";
import { voiceInteger } from "../voice-numbers.ts";

const months =
  "january february march april may june july august september october november december".split(
    " ",
  );
const ordinal =
  "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(
    " ",
  );
function day(text: string) {
  const named = ordinal.indexOf(text);
  if (named !== -1) return named + 1;
  if (text === "thirtieth") return 30;
  const tens = /^(twenty|thirty) (\w+)$/.exec(text);
  if (tens) {
    const digit = ordinal.indexOf(tens[2]);
    if (digit >= 0 && digit < 9) return (tens[1] === "twenty" ? 20 : 30) + digit + 1;
  }
  const numeric = /^(\d{1,2})(st|nd|rd|th)$/.exec(text);
  if (numeric) {
    const value = Number(numeric[1]);
    const suffix = [1, 21, 31].includes(value)
      ? "st"
      : [2, 22].includes(value)
        ? "nd"
        : [3, 23].includes(value)
          ? "rd"
          : "th";
    return numeric[2] === suffix ? value : null;
  }
  return voiceInteger(text);
}
function year(text: string) {
  const separated = /^(nineteen|twenty) (oh )?(.+)$/.exec(text);
  if (separated) {
    const end = voiceInteger(separated[3]);
    if (end !== null && end < 100 && (separated[2] ? end < 10 : end >= 10))
      return (separated[1] === "nineteen" ? 1900 : 2000) + end;
  }
  return voiceInteger(text);
}
// Only process a date field extracted by the model. Never infer a missing
// year or consume another part of a multi-field utterance as a date.
export function dictatedDate(raw: string) {
  if (raw.length > 130) return null;
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:born (?:on )?|nat[oa] |nacid[oa] )/, "")
    .replace(/[.!]$/, "");
  const local = spokenAdministrativeDate(text);
  if (local) return local;
  const tokens = text
    .replace(/[-,]/g, " ")
    .replace(/\b(?:of|the)\b/g, " ")
    .trim()
    .split(/\s+/);
  const i = tokens.findIndex((t) => months.includes(t));
  if (i < 0 || i > 2) return null;
  const month = months.indexOf(tokens[i]) + 1;
  const answers = new Set<string>();
  for (const width of i === 0 ? [1, 2] : [i]) {
    const d = day(tokens.slice(i === 0 ? 1 : 0, (i === 0 ? 1 : 0) + width).join(" "));
    const y = year(tokens.slice(width + 1).join(" "));
    if (!d || d > 31 || !y || y < 1900 || y > 9999) continue;
    const value = calendarDate(String(d) + "/" + month + "/" + y);
    if (value) answers.add(value);
  }
  return answers.size === 1 ? [...answers][0] : null;
}
