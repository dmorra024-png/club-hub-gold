import { matchCatalog } from "./catalog-match.ts";
import type { CatalogAlias } from "./catalog-aliases.ts";

/**
 * Product matches for a voice stock movement. No hidden first-match choice:
 * an exact name wins only when unique, otherwise the operator must select.
 * This is selection only; backend confirmation and permissions are unchanged.
 */
export function voiceStockCandidates<T extends { name: string }>(
  products: readonly T[],
  normalizedTarget: string,
  normalize: (value: string) => string,
  aliases: readonly CatalogAlias[] = [],
): T[] {
  if (!normalizedTarget) return [];
  const match = matchCatalog(normalize(normalizedTarget), products, aliases);
  return match.product || match.candidates.length > 1 ? match.candidates : [];
}

/** Retain ordinary type-ahead search and only suggest close names when it is empty. */
export function catalogSearchRows<T extends { name: string }>(
  products: readonly T[],
  normalizedTarget: string,
  normalize: (value: string) => string,
  aliases: readonly CatalogAlias[] = [],
): readonly T[] {
  if (!normalizedTarget) return products;
  const direct = products.filter((p) => normalize(p.name).includes(normalizedTarget));
  return direct.length ? direct : matchCatalog(normalizedTarget, products, aliases).candidates;
}
