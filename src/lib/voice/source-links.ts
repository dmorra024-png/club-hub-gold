import { normalizeGenetics } from "../genetics-archive.ts";

/** Shared by the Worker and citation UI. A publisher allowlist alone is
 * insufficient: a valid URL must also be about the exact requested cultivar. */
export function voiceGeneticsSource(value: string, name: string) {
  if (
    typeof value !== "string" ||
    typeof name !== "string" ||
    value.length > 2000 ||
    /[\\%?#\s\u0000-\u001f]|\/\.{1,2}\//.test(value)
  )
    return null;
  try {
    const u = new URL(value);
    const host = u.hostname.replace(/^www\./, "");
    const slug = normalizeGenetics(name).replace(/ /g, "-");
    if (u.protocol !== "https:" || u.username || u.password || u.port || !slug || value !== u.href)
      return null;
    const parts = u.pathname.replace(/\/$/, "").slice(1).split("/");
    if (host === "leafly.com" && parts.length === 2 && parts[0] === "strains" && parts[1] === slug)
      return u.href;
    if (host === "strainpedia.com" && parts.length === 1 && parts[0] === slug) return u.href;
    if (
      host === "seedfinder.eu" &&
      /^(en|es)$/.test(parts[0]) &&
      parts[1] === "strain-info" &&
      parts[2] === slug &&
      (parts.length === 3 || (parts.length === 4 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parts[3])))
    )
      return u.href;
    if (
      host === "allbud.com" &&
      parts.length === 3 &&
      parts[0] === "marijuana-strains" &&
      /^(hybrid|(?:indica|sativa|ruderalis)(?:-dominant-hybrid)?)$/.test(parts[1]) &&
      parts[2] === slug
    )
      return u.href;
    return null;
  } catch {
    return null;
  }
}
