import { CatalogAliasPair, type CatalogAlias } from "./catalog-aliases.ts";
import type { GervisLearningRecord } from "../gervis-snoop/learning.ts";

export type CatalogMatch<T> = {
  status: "matched" | "ambiguous" | "not_found";
  product: T | null;
  candidates: T[];
  confidence: number;
};

export function approvedCatalogAliases(
  entries: readonly GervisLearningRecord[],
  clubId: string,
): CatalogAlias[] {
  if (!clubId) return [];
  const result: CatalogAlias[] = [];
  for (const e of entries) {
    if (e.clubId !== clubId || e.kind !== "pronunciation" || !e.approvedBy || !e.approvedAt)
      continue;
    const parsed = CatalogAliasPair.safeParse({ phrase: e.phrase, target: e.meaning });
    if (parsed.success) result.push(parsed.data);
    if (result.length >= 20) break;
  }
  return result;
}

const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
const words = (s: string) =>
  fold(s)
    .replace(/(\d)[.,](?=\d)/g, "$1decimal")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const spokenLetters: Readonly<Record<string, string>> = {
  ay: "a",
  ei: "a",
  bi: "b",
  be: "b",
  bee: "b",
  ci: "c",
  ce: "c",
  see: "c",
  di: "d",
  de: "d",
  dee: "d",
  ee: "e",
  effe: "f",
  efe: "f",
  ef: "f",
  gi: "g",
  ge: "g",
  gee: "g",
  ji: "g",
  acca: "h",
  hache: "h",
  aitch: "h",
  eye: "i",
  jay: "j",
  jota: "j",
  ka: "k",
  cappa: "k",
  kay: "k",
  elle: "l",
  ele: "l",
  el: "l",
  emme: "m",
  eme: "m",
  em: "m",
  enne: "n",
  ene: "n",
  en: "n",
  oh: "o",
  pi: "p",
  pe: "p",
  pee: "p",
  cu: "q",
  qu: "q",
  cue: "q",
  erre: "r",
  ere: "r",
  ar: "r",
  esse: "s",
  ese: "s",
  es: "s",
  ti: "t",
  te: "t",
  tee: "t",
  you: "u",
  vi: "v",
  uve: "v",
  ve: "v",
  vee: "v",
  ics: "x",
  equis: "x",
  ex: "x",
  why: "y",
  zeta: "z",
  zed: "z",
  zee: "z",
};
const letter = (s: string) =>
  /^[a-z]$/.test(s) ? s : Object.hasOwn(spokenLetters, s) ? spokenLetters[s] : "";

// Homophones such as "de", "el" or "ti" stand for letters only in a spelling sequence.
function spelled(value: string) {
  const tokens = words(value)
    .replace(/\b(?:doble uve|uve doble|doble ve|doppia vu|vu doppia|double u)\b/g, "w")
    .split(" ");
  const out: string[] = [];
  for (let i = 0; i < tokens.length;) {
    const first = i;
    let run = "";
    while (i < tokens.length && letter(tokens[i])) run += letter(tokens[i++]);
    if (i === first) out.push(tokens[i++]);
    else out.push(run.length >= 2 ? run : tokens[first]);
  }
  return out.join(" ");
}

const variants: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:jeis|heis|jais|hays|hais|eis|heiz|eiz)\b/g, "haze"],
  [/\b(?:cush|kushh|cushh)\b/g, "kush"],
  [/\b(?:widou|widoww|widov)\b/g, "widow"],
  [/\b(?:amnecia|amnezzia|amnezia)\b/g, "amnesia"],
  [
    /\b(?:fortitten|fortiten|forbitten|forbiten|forbidden|fortiden|forbiden|fortittenn)\b/g,
    "forbidden",
  ],
  [/\b(?:frut|frutt|fruttt|frutoo|fruito|fruitt|fruto|fruita)\b/g, "fruit"],
];
function spoken(value: string) {
  let key = spelled(value);
  for (const [pattern, label] of variants) key = key.replace(pattern, label);
  return key;
}

// Two-row Levenshtein, with a cutoff for names that cannot become a close match.
export function catalogDistance(a: string, b: string, cutoff = Math.max(a.length, b.length)) {
  if (Math.abs(a.length - b.length) > cutoff) return cutoff + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let current = Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      best = Math.min(best, current[j]);
    }
    if (best > cutoff) return cutoff + 1;
    [previous, current] = [current, previous];
  }
  return previous[b.length];
}

function digits(s: string) {
  return s.match(/\d+/g)?.join("/") ?? "";
}

/** Narrow resolver for draft field validation. No prefix, initialism or partial selection. */
export function strictCatalogLabel(input: string, candidates: readonly string[]) {
  const wanted = fold(input);
  if (!wanted || wanted.length > 100) return null;
  const exact = candidates.filter((n) => fold(n) === wanted);
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const pronounced = spoken(input);
  if (!pronounced) return null;
  const similar = candidates.filter((n) => spoken(n) === pronounced);
  if (similar.length) return similar.length === 1 ? similar[0] : null;
  if (wanted.length < 6) return null;
  const near = candidates.filter((n) => {
    const other = fold(n);
    return (
      other.length >= 6 &&
      digits(other) === digits(wanted) &&
      catalogDistance(wanted, other, 1) <= 1
    );
  });
  return near.length === 1 ? near[0] : null;
}

function packageName(value: string) {
  return value
    .replace(
      /^(?:(?:botellas?|bottigli[ae]|bottles?|latas?|lattin[ae]|cans?|unidades?|unita|units?)(?: d[ei]| of)? )/,
      "",
    )
    .replace(/\b(?:aguas|acque|waters|cervezas|birre|beers|refrescos|colas)\b/g, (s) =>
      s === "acque" ? "acqua" : s === "birre" ? "birra" : s.slice(0, -1),
    );
}

// Normalize common consonant/vowel spellings across Spanish, Italian and English.
// Keep vowels, word boundaries and every digit so similar short labels stay distinct.
function sound(value: string) {
  return value
    .replace(/ph/g, "f")
    .replace(/(?:ck|qu|c(?=[aou]))/g, "k")
    .replace(/(?:sh|sch|sc(?=[ie]))/g, "š")
    .replace(/(?:ee|ea)/g, "i")
    .replace(/oo/g, "u")
    .replace(/ai|ay|ei/g, "e")
    .replace(/gh(?=[ei])/g, "g")
    .replace(/[bv]/g, "b")
    .replace(/w/g, "v")
    .replace(/y/g, "i")
    .replace(/z/g, "s")
    .replace(/\bh/g, "")
    .replace(/([a-z])\1+/g, "$1");
}

function score(query: string, candidate: string) {
  if (!query || !candidate) return 0;
  if (candidate === query) return 0.98;
  const requestedDigits = digits(query);
  const existingDigits = digits(candidate);
  if (requestedDigits && existingDigits !== requestedDigits) return 0;
  const q = query.replaceAll(" ", ""),
    c = candidate.replaceAll(" ", "");
  if (q === c) return 0.97;
  const terms = candidate.split(" ");
  if (terms.length >= 2 && /^[a-z]{2,6}$/.test(q) && terms.map((p) => p[0]).join("") === q)
    return 0.9;
  const size = Math.max(c.length, q.length);
  const min = Math.min(q.length, c.length);
  if (min >= 5 && sound(candidate) === sound(query)) return 0.93;
  if (min >= 6 && requestedDigits === existingDigits) {
    const limit = size >= 12 ? 2 : 1;
    const distance = catalogDistance(q, c, limit);
    if (distance <= limit) return 0.96 - (distance / size) * 0.5;
  }
  // Require the entire request as contiguous whole words. A single shared word
  // inside a longer, different product name is never sufficient.
  if (q.length >= 2 && (" " + candidate + " ").includes(" " + query + " ")) return 0.82;
  return 0;
}

// A generic drink can be requested in a different language from the catalogue.
// Only suggest whole words, never translate a brand, invent an alias or infer a size.
const drinkFamilies = [
  new Set(["acqua", "agua", "water"]),
  new Set(["birra", "cerveza", "beer"]),
  new Set(["succo", "zumo", "juice"]),
  new Set(["caffe", "cafe", "coffee"]),
];

// A second, deliberately non-actionable pass for misheard vowels across words.
// Keep the full sequence of consonants, word count, initials and word lengths.
// Codes, sizes and short strings must be resolved by the stricter path above.
function uncertainVowels(query: string, candidate: string) {
  if (
    query.length !== candidate.length ||
    query.length < 9 ||
    query.length > 64 ||
    !/^[a-z]{3,}(?: [a-z]{3,}){1,3}$/.test(query) ||
    query.replace(/[aeiou]/g, "_") !== candidate.replace(/[aeiou]/g, "_")
  )
    return false;
  const terms = candidate.split(" ");
  return query
    .split(" ")
    .every((word, i) => terms[i][0] === word[0] && catalogDistance(word, terms[i], 1) <= 1);
}

/** These labels are hints only. Resolve them against authorized live rows. */
export function catalogAliasTargets(input: string, aliases: readonly CatalogAlias[]) {
  const phrase = fold(input);
  return [...new Set(aliases.filter((a) => fold(a.phrase) === phrase).map((a) => a.target))];
}

/** Names in 'products' must be current, active and authorized by the caller.
 * Confidence is a deterministic ranking score, not a measured STT probability.
 * Only 'matched' can supply a draft item. Alternatives are never auto-selected. */
export function matchCatalog<T extends { name: string }>(
  input: string,
  products: readonly T[],
  aliases: readonly CatalogAlias[] = [],
): CatalogMatch<T> {
  const missing: CatalogMatch<T> = {
    status: "not_found",
    product: null,
    candidates: [],
    confidence: 0,
  };
  if (!input || input.length > 160) return missing;
  const raw = fold(input);
  if (!raw) return missing;
  const choose = (rows: T[], confidence: number, allow = true): CatalogMatch<T> => {
    if (!rows.length) return missing;
    const one = rows.length === 1 && allow;
    return {
      status: one ? "matched" : "ambiguous",
      product: one ? rows[0] : null,
      candidates: rows,
      confidence,
    };
  };
  // Punctuation cannot disambiguate spoken names such as "Cola-X" and "Cola X".
  const literal = words(raw);
  if (!literal) return missing;
  const exact = products.filter((row) => words(row.name) === literal);
  if (exact.length) return choose(exact, exact.some((row) => fold(row.name) === raw) ? 1 : 0.98);
  const desired = spoken(packageName(literal));
  if (!desired) return missing;
  const targets = catalogAliasTargets(raw, aliases).map(fold);
  if (targets.length) {
    // Removed/renamed products invalidate their alias rather than matching a neighbour.
    return choose(
      products.filter((p) => targets.includes(fold(p.name))),
      0.99,
    );
  }
  const family = drinkFamilies.find((set) => set.has(desired));
  const ranked = products.map((item) => {
    const name = packageName(spoken(item.name));
    const direct = score(desired, name);
    const suggestion = family && name.split(" ").some((term) => family.has(term));
    return { item, name, score: direct || (suggestion ? 0.7 : 0) };
  });
  const eligible = ranked.filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!eligible.length) {
    const close = ranked.filter((x) => uncertainVowels(desired, x.name));
    return choose(
      close.map((x) => x.item),
      0.65,
      false,
    );
  }
  const best = eligible[0].score;
  // Only a unique literal label, or a scoped approved alias, can settle
  // alternatives without asking. E.g. "aguas" may refer to a specific size.
  return choose(
    eligible.map((x) => x.item),
    best,
    best > 0.82 || (best === 0.82 && desired.length >= 3),
  );
}
