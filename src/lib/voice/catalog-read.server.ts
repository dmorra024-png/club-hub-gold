import { catalogAliasTargets, matchCatalog } from "./catalog-match.ts";
import type { CatalogAlias } from "./catalog-aliases.ts";
import { voiceDatabaseAllowed } from "./project.server.ts";
import { z } from "zod";
import type { AccountAccess } from "../access-context.ts";
import { normalizedPilotNames } from "../deepgram-pilot-policy.ts";
export const VoiceCatalogQuery = z
  .object({
    kind: z.enum(["products", "categories"]),
    query: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[\p{L}\p{N} .&'’()+,:%_/#-]+$/u),
  })
  .strict();
/** Bounded on-demand lookup beyond the initial pronunciation snapshot. Names ONLY. */
export async function voiceCatalogSearch(
  url: string,
  key: string,
  token: string,
  access: AccountAccess,
  args: unknown,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
  aliases: readonly CatalogAlias[] = [],
) {
  const input = VoiceCatalogQuery.parse(args);
  if (!voiceDatabaseAllowed(url) || !key || !token) throw Error("AUTH_CONFIG");
  if (
    access.status !== "active" ||
    !access.clubId ||
    !access.permissions.includes("manage_products")
  )
    throw Error("AUTH_FORBIDDEN");
  const target = new URL(
    "/rest/v1/" + (input.kind === "products" ? "products" : "product_categories"),
    url,
  );
  target.searchParams.set("select", "name");
  target.searchParams.set("club_id", "eq." + access.clubId);
  target.searchParams.set(
    "or",
    input.kind === "products"
      ? "(active.eq.true,active.is.null)"
      : "(archived.eq.false,archived.is.null)",
  );
  target.searchParams.set("name", "ilike.%" + input.query.replace(/[\\%_]/g, "\\$&") + "%");
  target.searchParams.set("order", "name.asc");
  const deadline = AbortSignal.timeout(6000);
  async function lookup(limit: number) {
    target.searchParams.set("limit", String(limit));
    const response = await fetcher(new URL(target), {
      method: "GET",
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: {
        Authorization: "Bearer " + token,
        apikey: key,
        "Cache-Control": "no-cache, no-store",
      },
    });
    if (!response.ok)
      throw Error(
        response.status === 403
          ? "AUTH_FORBIDDEN"
          : response.status === 401
            ? "AUTH_FAILED"
            : "CATALOG_UNAVAILABLE",
      );
    const rows = await response.json();
    if (
      !Array.isArray(rows) ||
      rows.length > limit ||
      rows.some((r) => !r || typeof r.name !== "string")
    )
      throw Error("CATALOG_UNAVAILABLE");
    // Preserve duplicate names while deciding ambiguity. Never pass an ID, price or
    // other database field through, even on a malformed PostgREST response.
    const labels = rows.flatMap((r) => normalizedPilotNames([r], 1).map((name) => ({ name })));
    if (rows.length && !labels.length) throw Error("CATALOG_UNAVAILABLE");
    return { labels, truncated: rows.length === limit || labels.length !== rows.length };
  }

  // Direct lookup works anywhere in a large catalog. Only when it finds nothing
  // do one bounded, names-only phonetic pass within the same club and deadline.
  const hints = input.kind === "products" ? aliases : [];
  let page = await lookup(7);
  const direct = page.labels.length > 0;
  if (!direct) {
    const labels = catalogAliasTargets(input.query, hints);
    const approved =
      labels.length === 1 &&
      VoiceCatalogQuery.safeParse({
        kind: input.kind,
        query: labels[0],
      }).success;
    if (approved) {
      // A known pronunciation can also resolve beyond the bounded fuzzy page.
      // Escape PostgREST wildcards and still require an exact live club label.
      target.searchParams.set("name", "ilike." + labels[0].replace(/[\\%_]/g, "\\$&"));
      page = await lookup(7);
    } else {
      target.searchParams.delete("name");
      page = await lookup(251);
    }
  }
  const ranked = matchCatalog(input.query, page.labels, hints);
  const candidates = ranked.candidates.length ? ranked.candidates : direct ? page.labels : [];
  const matches = normalizedPilotNames(candidates, 6);
  const truncated = page.truncated || candidates.length > 6;
  return {
    kind: input.kind,
    matches,
    truncated,
    status: truncated
      ? "ambiguous"
      : ranked.status === "not_found" && direct
        ? "ambiguous"
        : ranked.status,
    confidence: ranked.confidence,
    source: "authorized-club-catalog",
    persisted: false,
  };
}
