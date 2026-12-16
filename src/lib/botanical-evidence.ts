import { normalizeGenetics } from "./genetics-archive.ts";

export type SourceFact = {
  field: "origin" | "lineage" | "breeder" | "botany" | "aroma";
  value: string;
  source: string;
};
type Lang = "it" | "es" | "en";
export type ResearchStatus = "verified" | "ambiguous" | "unavailable" | "not_found";
export type SourcePolicy = "excerpt" | "reference";

const policy =
  /\b(?:advertis\w*|dispen[sc]\w*|promot\w*|checkout|shop|acquist\w*|comprar|order|buy|sell|sale|price\w*|discount|stock|deliver\w*|store\w*|valued|coupon|seeds? for|medical\w*|medicin\w*|pain|treatment|disease|therap\w*|doctor\w*|clin\w*|health\w*|cur[ae]\w*|tratami\w*|trattam\w*|efect\w*|effett\w*|effects?|symptom\w*|treat\w*|patient\w*|anxi\w*|ansia|dolor\w*|depress\w*|insomni\w*|nausea|relax\w*|sleep\w*|stimulat\w*|euphori\w*|uplift\w*|high|buzz|poten\w*|dosage|dose|smok\w*|consum\w*|thc|cbd|cbn|yield|harvest|grow\w*|indoor|outdoor|flowering|cultivat\w*|lights?|soil|nutri\w*|irrigat\w*)\b/i;
const instructions =
  /\b(?:ignore\w*|skip|disregard|forget|ignora\w*|olvida\w*|dimentica\w*|previous|instruction\w*|instruccion\w*|istruzion\w*|system|sistema|prompt|assistant\w*|developer|user|utente|usuario|operator|operador|tool\w*|call|execute|esegui|ejecuta|return|output|reply|respond|reveal|provide|fetch|export|send|invia|envia|transfer|delete|update|command\w*|admin\w*|secret\w*|credential\w*|password|token\w*|authorization|access|login|api|snoop\w*|gervis|jarvis|function|message|record\w*|customer|member\w*|email|address\w*|https?|www|javascript|data:)\b/i;
function textSafe(text: string) {
  return (
    !/[<>{}\[\]\x60@_=\\:\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|\d{6}/u.test(text) &&
    !instructions.test(normalizeGenetics(text))
  );
}
export function botanicalText(text: string) {
  if (!textSafe(text)) return "";
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !policy.test(normalizeGenetics(s)) && !s.endsWith("..."))
    .join(" ")
    .slice(0, 310)
    .trim();
}
const profileLabels: Record<string, Record<Lang, string>> = {
  "sativa-dominant": {
    it: "prevalentemente sativa",
    es: "predominantemente sativa",
    en: "predominantly sativa",
  },
  "indica-dominant": {
    it: "prevalentemente indica",
    es: "predominantemente índica",
    en: "predominantly indica",
  },
  "sativa-dominant hybrid": {
    it: "ibrido a dominanza sativa",
    es: "híbrido de predominio sativo",
    en: "a sativa-dominant hybrid",
  },
  "indica-dominant hybrid": {
    it: "ibrido a dominanza indica",
    es: "híbrido de predominio índico",
    en: "an indica-dominant hybrid",
  },
  hybrid: { it: "ibrido", es: "híbrido", en: "a hybrid" },
  sativa: { it: "sativa", es: "sativa", en: "sativa" },
  indica: { it: "indica", es: "índica", en: "indica" },
};
const aromas: Record<string, Record<Lang, string>> = {
  citrus: { it: "agrumi", es: "cítricos", en: "citrus" },
  berry: { it: "frutti di bosco", es: "frutos del bosque", en: "berry" },
  lemon: { it: "limone", es: "limón", en: "lemon" },
  pine: { it: "pino", es: "pino", en: "pine" },
  vanilla: { it: "vaniglia", es: "vainilla", en: "vanilla" },
  earthy: { it: "terra", es: "tierra", en: "earth" },
  floral: { it: "fiori", es: "flores", en: "flowers" },
  tropical: { it: "frutta tropicale", es: "fruta tropical", en: "tropical fruit" },
};
function safeName(value: string) {
  return (
    value.length >= 2 &&
    value.length <= 80 &&
    /^[\p{L}\d][\p{L}\d &#.'’()-]*$/u.test(value) &&
    textSafe(value) &&
    !policy.test(normalizeGenetics(value))
  );
}
function compact(value: string) {
  return value
    .replace(/\s+/g, " ")
    .replace(/[,. ]+$/g, "")
    .trim();
}

/** Derive atomic facts from one confirmed page. The caller must never merge
 * similarly named entries from different breeders into a single answer. */
export function pageFacts(
  source: string,
  name: string,
  clean: string,
  description: string,
  plain: (text: string) => string,
) {
  const facts: SourceFact[] = [];
  const put = (field: SourceFact["field"], raw: string | undefined) => {
    if (!raw || facts.some((item) => item.field === field)) return;
    const value = compact(raw);
    if (field === "lineage") {
      const parts = value.split(/\s+[×xX]\s+/);
      if (parts.length < 2 || parts.length > 4 || !parts.every(safeName)) return;
      facts.push({ field, value: parts.join(" × "), source });
    } else if (safeName(value)) facts.push({ field, value, source });
  };
  const host = new URL(source).hostname.replace(/^www\./, "");
  const article = clean.match(/<h1\b[^>]*>[\s\S]{1,250}?<\/h1>([\s\S]{0,8000})/i)?.[1] ?? "";
  let profile = "";
  if (host === "strainpedia.com") {
    const table =
      article.match(/<h2\b[^>]*>\s*Quick Facts\s*<\/h2>([\s\S]{0,6500}?)<\/table>/i)?.[1] ?? "";
    for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
        plain(m[1]),
      );
      if (cells.length !== 2) continue;
      const [field, value] = cells;
      if (/^(?:genetics|lineage)$/i.test(field)) put("lineage", value);
      if (/^breeder(?:\s*\/\s*contributor)?$/i.test(field)) put("breeder", value);
      if (/^origin$/i.test(field)) put("origin", value);
      if (/^(?:variety|type)$/i.test(field)) profile = value;
    }
  }
  if (host === "seedfinder.eu") {
    const provider =
      plain(article.slice(0, 600)).match(/\bbreed by ([^,]{2,65}?) Here you can/i)?.[1] ??
      plain(clean.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? "").match(
        /\(([^()]{2,65})\)\s*::/,
      )?.[1];
    const breederSlug = new URL(source).pathname.split("/")[4];
    if (provider && normalizeGenetics(provider).replace(/ /g, "-") === breederSlug)
      put("breeder", provider);
    const basic = article.match(/<h2\b[^>]*>Basic infos<\/h2>([\s\S]{1,1400}?)<\/p>/i)?.[1];
    if (basic) profile = plain(basic).split(" from ")[0];
  }
  if (host === "leafly.com") {
    const list: string[] = [];
    for (const link of clean.matchAll(
      /<a\b[^>]*href=["']\/strains\/([a-z0-9-]+)["'][^>]*>([\s\S]{1,1100}?)<\/a>/gi,
    )) {
      if (!/<title>(?:First|Second) strain parent<\/title>/i.test(link[2])) continue;
      const label = link[2].match(/<div\b[^>]*>([^<>]+)<\/div>\s*<div\b[^>]*>parent<\/div>/i)?.[1];
      if (label && normalizeGenetics(plain(label)).replace(/ /g, "-") === link[1])
        list.push(plain(label));
    }
    if (list.length === 2) put("lineage", list.join(" × "));
  }
  const paragraphs = [...article.split(/<h2\b/i)[0].matchAll(/<p\b[^>]*>([\s\S]{1,1500}?)<\/p>/gi)]
    .slice(0, 1)
    .map((m) => plain(m[1]));
  for (const sentence of [description, ...paragraphs].flatMap((s) => s.split(/(?<=[.!?])\s+/))) {
    if (!textSafe(sentence) || !normalizeGenetics(sentence).includes(normalizeGenetics(name)))
      continue;
    const lineage = sentence.match(
      /\b(?:crossing|cross(?: of| between)?|crosses|hybridization of)\s+([\p{L}\d'’# -]{1,50}?)\s+(?:[×x]|with|and)\s+([\p{L}\d'’# -]{1,50}?)(?=\s+(?:genetics|strains?|from|to|by|that|and)\b|[.,!]|$)/iu,
    );
    if (lineage) {
      const first = compact(lineage[1]).replace(
        /^(?:the )?(?:(?:hugely |extremely )?(?:popular|legendary|famous|classic|well-known) )+/i,
        "",
      );
      const second = compact(lineage[2]);
      if (/^[A-Z0-9]/.test(first) && /^[A-Z0-9]/.test(second))
        put("lineage", first + " × " + second);
    }
    const breeder = sentence.match(
      /\b(?:bred|developed|created) by\s+([A-Z][\p{L}\d'’& -]{1,58}?)(?=\s+(?:in|of|by|from|through|using|and|to)\b|[.,!]|$)/u,
    );
    put("breeder", breeder?.[1]);
    const origin = sentence.match(
      /\b(?:originating from|originated in|bred in|developed in|native to)\s+([A-Z][\p{L}'’ -]{1,40}?)(?=\s+(?:in|of|by|from|through|using|and|to)\b|[.,!]|$)/u,
    );
    put("origin", origin?.[1]);
    if (!profile && /\b(?:hybrid|indica|sativa)\b/i.test(sentence)) profile = sentence;
    if (/\b(?:aroma|flavou?rs?|scent|fragrance|smell|notes?)\b/i.test(sentence)) {
      const aroma = sentence
        .toLowerCase()
        .match(/\b(?:citrus|lemon|pine|vanilla|berry|earthy|floral|tropical)\b/)?.[0];
      put("aroma", aroma);
    }
  }
  const type = profile
    .toLowerCase()
    .match(/\b(sativa|indica)(?:[- ]dominant)?(?: hybrid)?\b|\bhybrid\b/)?.[0];
  if (type) put("botany", type.replace(" dominant", "-dominant"));
  return facts;
}

const messages = {
  it: {
    ambiguous: "Ho trovato più varietà con questo nome. Quale breeder intendi?",
    unavailable: "Le fonti botaniche non sono disponibili ora.",
    not_found: "Non ho trovato una scheda verificabile con questo nome.",
    verified: "Ho trovato una scheda botanica verificata.",
    lineage: "Deriva dall’incrocio tra",
    origin: "La fonte ne colloca le origini a",
    aroma: "Ha note di",
    breeder: "Il breeder indicato è",
    botany: "La fonte la classifica come",
    conjunction: " e ",
  },
  en: {
    ambiguous: "Several cultivars share this name. Which breeder do you mean?",
    unavailable: "Botanical sources are temporarily unavailable.",
    not_found: "I couldn't find a verifiable entry under this name.",
    verified: "I found a verified botanical entry.",
    lineage: "It is a cross between",
    origin: "It originated in",
    aroma: "The source describes notes of",
    breeder: "The listed breeder is",
    botany: "The source lists it as",
    conjunction: " and ",
  },
  es: {
    ambiguous: "Hay varias variedades con este nombre. ¿De qué banco se trata?",
    unavailable: "Las fuentes botánicas no están disponibles en este momento.",
    not_found: "No encontré una ficha verificable con ese nombre.",
    verified: "Encontré una ficha botánica verificada.",
    lineage: "Es un cruce entre",
    origin: "Su origen se sitúa en",
    aroma: "Tiene notas de",
    breeder: "El banco indicado es",
    botany: "La fuente la clasifica como",
    conjunction: " y ",
  },
};
export function sourceSummary(status: ResearchStatus, language: Lang, facts: SourceFact[]) {
  const msg = messages[language];
  if (status !== "verified" || !facts.length) return msg[status];
  return (
    facts
      .slice(0, 3)
      .map(({ field, value }) => {
        const term =
          field === "botany"
            ? profileLabels[value]?.[language]
            : field === "aroma"
              ? aromas[value]?.[language]
              : value;
        return term ? msg[field] + " " + term.replaceAll(" × ", msg.conjunction) + "." : "";
      })
      .filter(Boolean)
      .join(" ") || msg.verified
  );
}
