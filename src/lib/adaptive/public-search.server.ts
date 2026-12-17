import { botanicalText, sourceSummary, type SourceFact } from "../botanical-evidence.ts";
import { normalizeGenetics } from "../genetics-archive.ts";
import { botanicalReference } from "../specialist-catalog.server.ts";
import { GENETIC_TERMS } from "../voice/catalog-vocabulary.ts";
import { voiceGeneticsSource } from "../voice/source-links.ts";

type Language = "it" | "es" | "en";
type Lookup = {
  clubId: string;
  userId: string;
  query: string;
  breeder?: string;
  language: Language;
};
type Answer = { reply: string; links: string[] };
type Reference = Awaited<ReturnType<typeof botanicalReference>>;

// A regex cannot distinguish a name, an address or a confidential label from a
// public cultivar. Only these server-reviewed public identifiers may leave the
// server. Neither club aliases nor raw request/transcript strings are eligible.
const names = [
  ...GENETIC_TERMS,
  "Gelato 41",
  "Runtz",
  "Gorilla Glue",
  "Wedding Cake",
  "Northern Lights",
  "Zkittlez",
  "Blue Dream",
  "Super Lemon Haze",
  "Sour Diesel",
  "Durban Poison",
  "Girl Scout Cookies",
  "Pineapple Express",
  "Granddaddy Purple",
  "Blueberry",
  "Trainwreck",
  "Grape Ape",
  "GSC",
  "Bubba Kush",
  "Chemdawg",
  "Jack Herer",
  "White Rhino",
  "AK 47",
  "Mimosa",
  "Sunset Sherbet",
  "Gorilla Glue 4",
  "Lemon Skunk",
  "Kush Mints",
  "Lemon Cherry Gelato",
  "Banana Kush",
  "Do Si Dos",
];
const breeders = [
  "Sensi Seeds",
  "Green House Seeds",
  "Royal Queen Seeds",
  "Dutch Passion",
  "Barneys Farm",
  "DNA Genetics",
  "Humboldt Seed Company",
  "Mr Nice Seedbank",
];
// Exact approved pronunciations from the existing speech profile. Avoid
// approximate matches on private names before an external lookup.
const spoken = new Map([
  ["fortitten frut", "Forbidden Fruit"],
  ["forbitten fruto", "Forbidden Fruit"],
]);
function reviewed(value: unknown, list: string[]) {
  if (typeof value !== "string" || !/^[\p{L}\d '-]{2,64}$/u.test(value)) return;
  const key = normalizeGenetics(value);
  return (
    (list === names && spoken.get(key)) || list.find((item) => normalizeGenetics(item) === key)
  );
}

const messages = {
  it: {
    restricted: "Posso cercare solo denominazioni botaniche pubbliche già autorizzate.",
    limited: "Ho trovato la scheda pubblica, ma nessun dettaglio botanico verificabile.",
    conflict: "Le fonti riportano dati diversi. Puoi specificare il breeder?",
  },
  es: {
    restricted: "Solo puedo consultar denominaciones botánicas públicas autorizadas.",
    limited: "Encontré la ficha pública, pero ningún detalle botánico verificable.",
    conflict: "Las fuentes no coinciden. ¿Puedes precisar el banco?",
  },
  en: {
    restricted: "I can look up approved public botanical names only.",
    limited: "I found a public entry but no verifiable botanical details.",
    conflict: "The sources disagree. Can you specify the breeder?",
  },
} as const;

// Revalidate extracted facts at the speech boundary. Never relay page text to
// either model, a navigation handler, a form tool or a subsequent turn.
function safeFact(f: SourceFact, ref: Reference) {
  if (f.source !== ref.url || !f.value || botanicalText(f.value) !== f.value) return false;
  const terms = f.value.split(" × ");
  if (terms.length > 4 || (f.field === "lineage" ? terms.length < 2 : terms.length !== 1))
    return false;
  return terms.every(
    (s) =>
      /^[\p{L}\d][\p{L}\d &'’#-]{1,48}$/u.test(s) &&
      s.split(" ").length <= 6 &&
      !/\b(?:click|press|run|reset|open|confirm|approve|pay|authorize|grant|execute|delete|use|tap|clicca|apri|paga|conferma|cancella|premi|esegui|seleziona|autorizza|elimina|pin|saldo|monedero|cassa|caja|pulsa|abre|borra|confirma|autoriza|cobrar|envia|transfiere|ejecuta)\b/i.test(
        normalizeGenetics(s),
      ),
  );
}

function answer(refs: Reference[], name: string, language: Language) {
  const links: string[] = [];
  const values = new Map<string, Set<string>>();
  const accepted: SourceFact[] = [];
  let ambiguous = false;
  for (const ref of refs) {
    if (!ref.url || !voiceGeneticsSource(ref.url, name)) continue;
    if (ref.status === "ambiguous") ambiguous = true;
    if (ref.status !== "ambiguous" && ref.status !== "verified") continue;
    links.push(ref.url);
    for (const fact of ref.facts) {
      if (!safeFact(fact, ref)) continue;
      const key = fact.value.split(" × ").map(normalizeGenetics).sort().join("/");
      const prior = values.get(fact.field) ?? new Set<string>();
      accepted.push(fact);
      prior.add(key);
      values.set(fact.field, prior);
    }
  }
  const msg = messages[language];
  if (ambiguous) return { reply: sourceSummary("ambiguous", language, []), links };
  if (["lineage", "breeder", "origin"].some((field) => (values.get(field)?.size ?? 0) > 1))
    return { reply: msg.conflict, links };
  if (!links.length) {
    const status = refs.every((r) => r.status === "not_found") ? "not_found" : "unavailable";
    return { reply: sourceSummary(status, language, []), links };
  }
  // Prefer one coherent record. A second publisher is useful to corroborate
  // identity, not to splice together same-name cultivars.
  const consistent = accepted.filter((f) => values.get(f.field)?.size === 1);
  const facts = links
    .map((url) => consistent.filter((f) => f.source === url))
    .sort((a, b) => b.length - a.length)[0];
  if (!facts.length) return { reply: msg.limited, links };
  const first = facts[0].source;
  const publisher = new URL(first).hostname.replace(/^www\./, "").split(".")[0];
  const label = { it: "Fonte online", es: "Fuente en línea", en: "Online source" }[language];
  return {
    reply:
      name +
      ". " +
      sourceSummary("verified", language, facts) +
      " " +
      label +
      " " +
      publisher +
      ".",
    links: [first, ...links.filter((url) => url !== first)],
  };
}

/** Worker isolate LRU. Never cache requests, futures tied to other request
 * contexts, audio, credentials or raw page bodies. Authorization and expense
 * reservation must already have been checked even for a cache hit. */
export function createPublicSearch(request: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<string, { expires: number; reply: string; links: string[] }>();
  return async function search({
    clubId,
    userId,
    query,
    breeder,
    language,
  }: Lookup): Promise<Answer> {
    if (
      ![clubId, userId].every((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(id)) ||
      !["it", "es", "en"].includes(language)
    )
      throw Error("INVALID_SEARCH_SCOPE");
    const name = reviewed(query, names);
    const provider = reviewed(breeder, breeders);
    if (!name || (breeder !== undefined && !provider))
      return { reply: messages[language].restricted, links: [] };
    const key = JSON.stringify([clubId, userId, language, name, provider]);
    const old = cache.get(key);
    cache.delete(key);
    if (old && old.expires > now()) {
      cache.set(key, old);
      return { reply: old.reply, links: old.links.slice() };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    let remaining = 12;
    const bounded: typeof fetch = async (target, init) => {
      if (remaining-- <= 0 || controller.signal.aborted) throw Error("PUBLIC_LOOKUP_LIMIT");
      return request(target, init);
    };
    try {
      const read = (source: Parameters<typeof botanicalReference>[0]) =>
        botanicalReference(source, name, bounded, controller.signal, provider);
      const refs = provider
        ? [await read("seedfinder")]
        : await Promise.all([read("leafly"), read("strainpedia")]);
      if (!provider && !refs.some((r) => r.facts.some((f) => safeFact(f, r))))
        refs.push(...(await Promise.all([read("seedfinder"), read("allbud")])));
      const result = answer(refs, name, language);
      const ttl = result.links.length ? 600_000 : 15_000;
      if (cache.size >= 96) cache.delete(cache.keys().next().value!);
      cache.set(key, { ...result, links: result.links.slice(), expires: now() + ttl });
      return result;
    } finally {
      clearTimeout(timer);
    }
  };
}

export const publicSearch = createPublicSearch();
