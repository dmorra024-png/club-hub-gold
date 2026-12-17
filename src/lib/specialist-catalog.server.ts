import { normalizeGenetics } from "./genetics-archive.ts";
import {
  botanicalText,
  pageFacts,
  type ResearchStatus,
  type SourceFact,
  type SourcePolicy,
} from "./botanical-evidence.ts";
import { voiceGeneticsSource } from "./voice/source-links.ts";
import type { CatalogImage } from "./catalog-enrichment.server";
export type CatalogDescription = {
  title: string;
  source: string;
  excerpt: string;
  details?: { topic: string; evidence: string }[];
};
const hosts = [
  "www.strainpedia.com",
  "strainpedia.com",
  "www.leafly.com",
  "leafly.com",
  "www.allbud.com",
  "allbud.com",
  "seedfinder.eu",
  "www.seedfinder.eu",
];
const decode = (s: string) =>
  s
    .replace(/&nbsp;/gi, " ")
    .replace(/&times;/gi, "×")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:x([a-f0-9]+)|(\d+));/gi, (_, hex, dec) => {
      const n = parseInt(hex || dec, hex ? 16 : 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/&#39;|&apos;/g, "'");
const plain = (s: string) =>
  decode(s.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
const norm = (s: string) =>
  plain(s)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export function specialistUrl(value: string) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      hosts.includes(u.hostname) &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.search &&
      !u.hash &&
      u.href === value
      ? u
      : null;
  } catch {
    return null;
  }
}
function meta(html: string, name: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes: Object & Record<string, string> = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs))
      attributes[m[1].toLowerCase()] = decode(m[3]);
    if ((attributes.property || attributes.name || "").toLowerCase() === name)
      return plain(attributes.content || "");
  }
  return "";
}
function stripHidden(html: string) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|template|noscript|nav|aside|button|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      " ",
    );
}
function titleOf(html: string) {
  return meta(html, "og:title") || plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "");
}
function matchesName(title: string, name: string) {
  const clean = norm(title.split(/\s*(?:\||::|\s[–—-]\s)\s*/)[0]);
  const needle = norm(name);
  if (!needle || needle.length < 3) return false;
  return (
    clean === needle ||
    (clean.startsWith(needle + " ") &&
      /^(?:(?:weed|cannabis|marijuana|hybrid|indica|sativa|strain|information|info|variety|profile|genetics|reviews|overview|cultivar)\b\s*)+$/.test(
        clean.slice(needle.length + 1),
      ))
  );
}

/** A page must identify the exact requested cultivar. A matching word inside
 * a longer cultivar name or a generic search results page isn't evidence. */
function identity(html: string, url: string, name: string) {
  if (!voiceGeneticsSource(url, name)) return false;
  const canonical = html.match(
    /<link\b(?=[^>]*\brel=["']canonical["'])[^>]*\bhref=["']([^"']+)["']/i,
  )?.[1];
  if (canonical) {
    try {
      const expected = new URL(url);
      const actual = new URL(decode(canonical), expected);
      if (
        !voiceGeneticsSource(actual.href, name) ||
        actual.hostname.replace(/^www\./, "") !== expected.hostname.replace(/^www\./, "") ||
        actual.pathname.replace(/\/$/, "") !== expected.pathname.replace(/\/$/, "")
      )
        return false;
    } catch {
      return false;
    }
  }
  const h1 = plain(html.match(/<h1\b[^>]*>([\s\S]{1,450}?)<\/h1>/i)?.[1] || "");
  return matchesName(h1 || titleOf(html), name);
}
function detailsFrom(clean: string) {
  const found = [...clean.matchAll(/<h([23])\b[^>]*>([\s\S]{1,400}?)<\/h\1>/gi)];
  const details: { topic: string; evidence: string }[] = [];
  for (let i = 0; i < found.length && details.length < 5; i++) {
    const topic = botanicalText(plain(found[i][2])).slice(0, 100);
    if (
      !/\b(?:genetics?|lineage|parents?|aroma|flavou?rs?|terpenes?|botanical|overview|appearance|profile|caracter[ií]sticas?|sabor|olor|origen)\b/i.test(
        topic,
      ) ||
      /review|buy|shop|similar|photos|popular|related|faq|frequently|availability|near you/i.test(
        topic,
      )
    )
      continue;
    const end = Math.min(found[i + 1]?.index ?? clean.length, found[i].index! + 1800);
    const block = clean.slice(found[i].index! + found[i][0].length, end);
    const evidence = botanicalText(plain(block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? ""));
    if (
      evidence.length >= 35 &&
      /\p{L}{4}/u.test(evidence) &&
      !details.some((item) => item.topic === topic)
    )
      details.push({ topic, evidence });
  }
  return details;
}
export function specialistSections(html: string, _name: string) {
  return detailsFrom(stripHidden(html));
}
function readPage(html: string, url: string, name: string, policy: SourcePolicy) {
  const clean = stripHidden(html);
  if (!identity(clean, url, name)) return null;
  const description =
    meta(clean, "description") ||
    meta(clean, "og:description") ||
    plain(
      clean.match(/<h1\b[^>]*>[\s\S]{1,450}?<\/h1>\s*<p\b[^>]*>([\s\S]{1,1300}?)<\/p>/i)?.[1] || "",
    );
  const facts = pageFacts(url, name, clean, description, plain);
  if (new URL(url).hostname.endsWith("seedfinder.eu") && !facts.some((f) => f.field === "breeder"))
    return null;
  if (
    /\b(?:page not found|not available|no results|cookie consent|access denied|enable javascript)\b/i.test(
      description,
    )
  )
    return null;
  const excerpt = botanicalText(description).split(/\s+/).slice(0, 55).join(" ");
  if (
    !facts.length &&
    (excerpt.length < 20 ||
      !/\b(cultivar|gen[eé]ticas?|strain|cannabis|bot[aá]nic[aol]+|variety|terpene|lineage|aroma|variedad)\b/iu.test(
        excerpt,
      ))
  )
    return null;
  // Some publishers allow reference only. Only names and extracted facts
  // leave the parser in that case, never prose, article markup or images.
  const entry: CatalogDescription = {
    title: name,
    source: url,
    excerpt: policy === "excerpt" ? excerpt : "",
    details: policy === "excerpt" ? detailsFrom(clean) : [],
  };
  return { entry, facts };
}
export function specialistDescription(
  html: string,
  url: string,
  name: string,
): CatalogDescription | null {
  return readPage(html, url, name, "excerpt")?.entry ?? null;
}
export function specialistImages(html: string, source: string, name: string): CatalogImage[] {
  const origin = specialistUrl(source);
  if (!origin || norm(name).length < 3) return [];
  const candidates: CatalogImage[] = [];
  let visited = 0;
  const walk = (value: any) => {
    if (++visited > 150 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (value["@type"] === "ImageObject") {
      try {
        const image = new URL(value.contentUrl || value.url),
          license = new URL(value.license);
        const publisher = origin.hostname.replace(/^www\./, "");
        const author = plain(
          typeof value.creator === "string"
            ? value.creator
            : value.creator?.name || value.creditText || "",
        );
        const label = plain(value.caption || value.name || "");
        if (
          image.protocol === "https:" &&
          !image.username &&
          !image.password &&
          !image.port &&
          !image.search &&
          (image.hostname === publisher || image.hostname.endsWith("." + publisher)) &&
          license.protocol === "https:" &&
          license.hostname === "creativecommons.org" &&
          /^\/(?:licenses\/by(?:-sa)?\/[1-4]\.0|publicdomain\/zero\/1\.0)(?:\/|$)/.test(
            license.pathname,
          ) &&
          author &&
          (" " + norm(label) + " ").includes(" " + norm(name) + " ")
        ) {
          candidates.push({
            url: image.href,
            source,
            title: label.slice(0, 180),
            author: author.slice(0, 180),
            license: license.pathname.includes("/zero/")
              ? "CC0"
              : license.pathname.includes("/by-sa/")
                ? "CC BY-SA " + license.pathname.split("/")[3]
                : "CC BY " + license.pathname.split("/")[3],
            license_url: license.href,
          });
        }
      } catch {}
    }
    for (const [key, item] of Object.entries(value))
      if (!["description", "text", "articleBody"].includes(key)) walk(item);
  };
  for (const match of html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      walk(JSON.parse(match[1]));
    } catch {}
  }
  return candidates.slice(0, 3);
}
export function robotsAllow(text: string, path: string) {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let group = { agents: [] as string[], rules: [] as { allow: boolean; pattern: string }[] };
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase(),
      value = match[2].trim();
    if (key === "user-agent") {
      if (group.rules.length) {
        groups.push(group);
        group = { agents: [], rules: [] };
      }
      group.agents.push(value.toLowerCase());
    } else if (value && group.agents.length)
      group.rules.push({ allow: key === "allow", pattern: value });
  }
  groups.push(group);
  let best = -1;
  let rules: { allow: boolean; pattern: string }[] = [];
  for (const g of groups) {
    const specificity = Math.max(
      -1,
      ...g.agents.map((a) => (a === "*" ? 0 : "snoop".startsWith(a) ? a.length : -1)),
    );
    if (specificity > best) {
      best = specificity;
      rules = g.rules;
    } else if (specificity === best && best >= 0) rules.push(...g.rules);
  }
  // Wildcards in robots.txt are untrusted. Do not construct a regex
  // with repeated greedy captures from arbitrary publisher input.
  const matches = rules.filter(({ pattern }) => {
    const anchored = pattern.endsWith("$");
    const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
    const first = parts[0];
    if (!path.startsWith(first)) return false;
    let offset = first.length;
    for (let i = 1; i < parts.length; i++) {
      const index =
        anchored && i === parts.length - 1
          ? path.length - parts[i].length
          : path.indexOf(parts[i], offset);
      if (index < offset || !path.startsWith(parts[i], index)) return false;
      offset = index + parts[i].length;
    }
    return !anchored || offset === path.length;
  });
  matches.sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow));
  return matches[0]?.allow ?? true;
}
type SourcePage =
  | { status: "verified"; entry: CatalogDescription; facts: SourceFact[]; images: CatalogImage[] }
  | { status: Exclude<ResearchStatus, "verified">; evidence?: string };
const missing: SourcePage = { status: "not_found" };
const down: SourcePage = { status: "unavailable" };
const publisher = (url: URL) => url.hostname.replace(/^www\./, "");

async function get(url: URL, request: typeof fetch, signal: AbortSignal) {
  if (signal.aborted) throw Error("SOURCE_TIMEOUT");
  return request(url, {
    method: "GET",
    redirect: "manual",
    credentials: "omit",
    signal,
    headers: {
      "User-Agent": "SNOOP/1.0 (informational catalog lookup)",
      Accept: "text/html,application/xhtml+xml,text/plain",
    },
  });
}
async function textResponse(response: Response, limit: number, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("EMPTY_SOURCE");
  const decoder = new TextDecoder();
  let length = 0,
    text = "";
  try {
    while (length < limit) {
      if (signal.aborted) throw Error("SOURCE_TIMEOUT");
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, limit - length), { stream: true });
      length += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return text + decoder.decode();
}
async function discard(response: Response) {
  await response.body?.cancel().catch(() => {});
}
function canonicalRedirect(response: Response, url: URL) {
  const location = response.headers.get("location");
  if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return null;
  try {
    const next = new URL(location, url);
    if (!specialistUrl(next.href) || publisher(next) !== publisher(url)) return null;
    return next;
  } catch {
    return null;
  }
}

/** One deadline per publisher. Independent robots checks run again before
 * visiting a canonical WWW alias. Never follow links to a challenge or shop. */
async function permission(url: URL, request: typeof fetch, signal: AbortSignal) {
  let target = new URL("/robots.txt", url);
  for (let n = 0; n < 2; n++) {
    const response = await get(target, request, signal);
    if (response.status === 404 || response.status === 410) {
      await discard(response);
      return "";
    }
    if (!response.ok) {
      const candidate = canonicalRedirect(response, target);
      await discard(response);
      if (!candidate || candidate.pathname !== "/robots.txt") return null;
      target = candidate;
      continue;
    }
    const rules = await textResponse(response, 64000, signal);
    if (
      !/^\s*user-agent\s*:/im.test(rules) ||
      rules.length >= 64000 ||
      /<html|<!doctype/i.test(rules) ||
      /^content-signal:\s*[^\r\n]*\b(?:ai-input=no|search=no|use=none)\b/im.test(rules)
    )
      return null;
    return rules;
  }
  return null;
}
function seedVariants(clean: string, url: URL, name: string) {
  const links = new Set<string>();
  for (const link of clean.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    try {
      const current = new URL(decode(link[1]), url);
      if (current.origin !== url.origin || !voiceGeneticsSource(current.href, name)) continue;
      if (current.pathname.replace(/\/$/, "").split("/").length === 5)
        links.add(current.href.replace(/\/$/, ""));
      if (links.size === 2) break;
    } catch {}
  }
  return [...links];
}
async function fromPublisher(
  direct: string,
  name: string,
  request: typeof fetch,
  outer: AbortSignal | undefined,
  ms: number,
): Promise<SourcePage> {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  if (outer?.aborted) return down;
  outer?.addEventListener("abort", cancel, { once: true });
  const signal = abort.signal;
  const timeout = new Promise<SourcePage>((resolve) =>
    signal.addEventListener("abort", () => resolve(down), { once: true }),
  );
  const timer = setTimeout(cancel, ms);
  try {
    return await Promise.race([fetchEntry(direct, name, request, signal), timeout]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", cancel);
  }
}
async function fetchEntry(
  direct: string,
  name: string,
  request: typeof fetch,
  signal: AbortSignal,
): Promise<SourcePage> {
  const seen = new Set<string>(),
    rules = new Map<string, string>();
  let url = new URL(direct);
  let seedBreeder = url.pathname.split("/")[4];
  try {
    for (let n = 0; n < 4; n++) {
      if (seen.has(url.href) || !voiceGeneticsSource(url.href, name)) return down;
      if (
        publisher(url) === "seedfinder.eu" &&
        seedBreeder &&
        seedBreeder !== url.pathname.split("/")[4]
      )
        return down;
      seen.add(url.href);
      const robots = rules.get(url.origin) ?? (await permission(url, request, signal));
      if (robots === null || !robotsAllow(robots, url.pathname)) return down;
      rules.set(url.origin, robots);
      const response = await get(url, request, signal);
      if (!response.ok) {
        const next = canonicalRedirect(response, url);
        await discard(response);
        if (response.status === 404 || response.status === 410) return missing;
        if (!next) return down;
        url = next;
        continue;
      }
      const type = response.headers.get("content-type");
      if (type && !/^(text\/(?:html|plain)|application\/xhtml\+xml)(?:;|$)/i.test(type)) {
        await discard(response);
        return down;
      }
      const html = await textResponse(response, 480000, signal);
      if (
        !html.trim() ||
        /captcha challenge|cf-chl-|<title>Just a moment|<title>Access denied/i.test(html)
      )
        return down;
      if (publisher(url) === "seedfinder.eu" && !url.pathname.split("/")[4]) {
        const clean = stripHidden(html);
        if (!identity(clean, url.href, name)) return down;
        const variants = seedVariants(clean, url, name);
        if (variants.length > 1) return { status: "ambiguous", evidence: url.href };
        if (!variants.length) return down;
        url = new URL(variants[0]);
        seedBreeder = url.pathname.split("/")[4];
        continue;
      }
      const usage = /^content-signal:\s*[^\r\n]*\buse=reference\b/im.test(robots)
        ? "reference"
        : "excerpt";
      const result = readPage(html, url.href, name, usage);
      if (!result) return down;
      return {
        status: "verified",
        ...result,
        images: usage === "reference" ? [] : specialistImages(html, url.href, name),
      };
    }
    return down;
  } catch {
    return down;
  }
}

export async function searchSpecialistCatalog(
  name: string,
  request: typeof fetch = fetch,
  options: { signal?: AbortSignal; breeder?: string } = {},
) {
  const slug = normalizeGenetics(name).replace(/ /g, "-");
  const breeder = normalizeGenetics(options.breeder ?? "").replace(/ /g, "-");
  const seed = "https://seedfinder.eu/en/strain-info/" + slug;
  const read = (url: string, ms: number) => fromPublisher(url, name, request, options.signal, ms);
  const search = async (): Promise<SourcePage> => {
    if (slug.length < 3 || slug.length > 100 || (options.breeder && !breeder)) return missing;
    // A named breeder is part of the identity. Never quietly substitute
    // a generic entry or choose the first item from the breeder directory.
    if (breeder) return read(seed + "/" + breeder, 4200);
    const first = await read("https://www.leafly.com/strains/" + slug, 2550);
    if (first.status === "verified" || options.signal?.aborted) return first;
    const second = await read("https://www.strainpedia.com/" + slug + "/", 2650);
    if (second.status === "verified" || options.signal?.aborted) return second;
    const [directory, alternate] = await Promise.all([
      read(seed, 3950),
      read("https://www.allbud.com/marijuana-strains/hybrid/" + slug, 3850),
    ]);
    if (directory.status === "ambiguous" || directory.status === "verified") return directory;
    if (alternate.status === "verified") return alternate;
    return [first, second, directory, alternate].some((s) => s.status === "unavailable")
      ? down
      : missing;
  };
  const page = await search();
  const status = page.status;
  return {
    status,
    descriptions: page.status === "verified" ? [page.entry] : [],
    facts: page.status === "verified" ? page.facts : [],
    images: page.status === "verified" ? page.images.slice(0, 3) : [],
    evidence: page.status === "ambiguous" ? page.evidence : undefined,
    warning:
      status === "verified"
        ? "Ficha informativa con fuente verificada. Las imágenes solo se incorporan con licencia explícita."
        : status === "ambiguous"
          ? "Varias variedades comparten el nombre. Indica el banco."
          : status === "unavailable"
            ? "No se pudieron consultar todas las fuentes. Inténtalo más tarde."
            : "No se encontró una ficha verificable con ese nombre.",
  };
}

/** One explicit informational source, for comparing independent references
 * without falling through to the same publisher twice. The caller never
 * supplies a URL and receives neither page prose nor images. */
export async function botanicalReference(
  source: "leafly" | "strainpedia" | "seedfinder" | "allbud",
  name: string,
  request: typeof fetch,
  signal: AbortSignal,
  breeder?: string,
) {
  const slug = normalizeGenetics(name).replaceAll(" ", "-");
  const breederSlug = normalizeGenetics(breeder ?? "").replaceAll(" ", "-");
  if (
    slug.length < 3 ||
    slug.length > 100 ||
    (breeder && (!breederSlug || source !== "seedfinder"))
  )
    throw Error("INVALID_PUBLIC_NAME");
  const urls = {
    leafly: "https://www.leafly.com/strains/" + slug,
    strainpedia: "https://www.strainpedia.com/" + slug + "/",
    seedfinder:
      "https://seedfinder.eu/en/strain-info/" + slug + (breederSlug ? "/" + breederSlug : ""),
    allbud: "https://www.allbud.com/marijuana-strains/hybrid/" + slug,
  };
  const page = await fromPublisher(urls[source], name, request, signal, 3900);
  return {
    status: page.status,
    url: page.status === "verified" ? page.entry.source : page.evidence,
    facts: page.status === "verified" ? page.facts : [],
  };
}
