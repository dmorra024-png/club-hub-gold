import { z } from "zod";

// The local correction dictionary contains only explicitly approved pronunciation pairs.
// No utterances, audio, inferred aliases, document numbers or user-provided instructions.
const label = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} &'’#%.,+()_/-]+$/u)
  .refine(
    (value) =>
      /\p{L}/u.test(value) &&
      !/\d{6}|\b(?:dni|nie|passport|pasaporte|passaporto|password|contrase[nñ]a|telefono|tel[eé]fono|documento|iban|firma|ignore|prompt|system|instructions?|instrucciones|istruzioni)\b/i.test(
        value,
      ),
  );
export const CatalogAliasPair = z.object({ phrase: label, target: label }).strict();
export const CatalogAliasList = z.array(CatalogAliasPair).max(20);
export type CatalogAlias = z.infer<typeof CatalogAliasPair>;
type DeviceStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function scope(userId: string, clubId: string) {
  if (!userId?.trim() || !clubId?.trim()) throw Error("CATALOG_SCOPE");
  return "snoop:pronunciations:v1:" + JSON.stringify([userId, clubId]);
}

function read(store: DeviceStore, key: string) {
  const raw = store.getItem(key);
  if (!raw) return [];
  if (raw.length > 7000) throw Error("CATALOG_ALIASES_INVALID");
  return CatalogAliasList.parse(JSON.parse(raw));
}

/** In a voice request local storage is optional and untrusted. Never fall back to another user. */
export function getLocalCatalogAliases(
  userId: string,
  clubId: string,
  store?: DeviceStore,
): CatalogAlias[] {
  try {
    return read(store ?? window.localStorage, scope(userId, clubId));
  } catch {
    return [];
  }
}

export function administerLocalCatalogAliases(
  userId: string,
  clubId: string,
  request:
    | { operation: "list" }
    | { operation: "approve" | "remove"; item: CatalogAlias; confirmed: true },
  store: DeviceStore = window.localStorage,
) {
  const key = scope(userId, clubId);
  const items = read(store, key);
  if (request.operation === "list") return items;
  if (request.confirmed !== true || !["approve", "remove"].includes(request.operation))
    throw Error("CATALOG_APPROVAL_REQUIRED");
  const item = CatalogAliasPair.parse(request.item);
  const clean = (v: string) => v.normalize("NFKC").toLowerCase();
  const existing = items.find((row) => clean(row.phrase) === clean(item.phrase));
  if (request.operation === "remove" && existing && existing.target !== item.target)
    throw Error("CATALOG_STALE");
  const next = items.filter((row) => row !== existing);
  if (request.operation === "approve") next.unshift(item);
  const verified = CatalogAliasList.parse(next);
  if (next.length) store.setItem(key, JSON.stringify(verified));
  else store.removeItem(key);
  const after = read(store, key);
  if (JSON.stringify(after) !== JSON.stringify(verified)) throw Error("CATALOG_NOT_VERIFIED");
  return after;
}
