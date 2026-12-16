import { z } from "zod";
import { ambiguousQuantity, dictatedAmount } from "../gervis-snoop/dictated-values.ts";
import { checkoutDecimal, checkoutWeight } from "../order-checkout.ts";
import type { ReadOnlyCatalogProduct } from "../read-only-catalog.ts";
import { matchCatalog } from "./catalog-match.ts";

// The model may only segment this one utterance. It cannot provide an ID, a
// computed amount, a stock level or a post-discount price.
export const DictatedCatalogItems = z
  .object({
    items: z
      .array(
        z
          .object({
            product_name: z.string().trim().min(1).max(120),
            amount: z.string().trim().max(120),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

type Item = {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_type: "unit" | "gr";
  amount_cents?: number;
};
type Snapshot = { id: string; name: string; unit_type: string; sell_price: number };

const normalize = (s: string) => s.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
const grams = /\s*(?:gramos?|gramm[oi]|grams?|gr|g)$/;
const units =
  /\s+(?:botellas?|bottigli[ae]|bottles?|latas?|lattin[ae]|cans?|unidades?|unit[àa]|units?)$/;
const cash = /€|\b(?:eur|euros?|centimos?|céntimos?|centesim[oi]|cents?)\b/;

function parseAmount(raw: string, product: ReadOnlyCatalogProduct) {
  const money = cash.test(raw);
  if (product.unit_type === "unit" && (grams.test(raw) || money)) return null;
  if (product.unit_type === "gr" && (units.test(raw) || !raw)) return null;
  const value = raw.replace(units, "").replace(grams, "").trim();
  const decimal =
    (!value && !raw) || /^(a|an)$/.test(value)
      ? "1"
      : /^(medio|media|mezz[oa]|half|half a)$/.test(value)
        ? "0.5"
        : dictatedAmount(value, money, false, { quantity: !money, utterance: raw });
  if (!decimal || (!money && ambiguousQuantity(decimal, raw))) return null;
  if (money) {
    const cents = checkoutDecimal(decimal, 2);
    const quantity = cents && checkoutWeight(cents, Math.round(product.sell_price_eur * 100));
    return cents && quantity ? { quantity, amount_cents: cents } : null;
  }
  const quantity = Number(decimal);
  if (
    quantity <= 0 ||
    quantity > 100000 ||
    checkoutDecimal(decimal, 3) === null ||
    (product.unit_type === "unit" && !Number.isInteger(quantity))
  )
    return null;
  return { quantity };
}

/** This is the manual dictation review panel only. Validate every span in
 * order, then reconcile the entire batch with the live RLS-bound catalog.
 * A stale browser, invented word or omitted item invalidates the batch. */
export function resolveCatalogOrder(
  transcript: string,
  extracted: unknown,
  products: readonly ReadOnlyCatalogProduct[],
  snapshot: readonly Snapshot[],
) {
  const fail = (status: "ambiguous" | "not_found") => ({ status, items: [] as Item[] });
  const result = DictatedCatalogItems.safeParse(extracted);
  if (!result.success) return fail("not_found");
  let remaining = normalize(transcript)
    .replace(/^(?:añade|agrega|aggiungi|add)\s+/, "")
    .replace(/[?!.,;]+$/, "");
  const items: Item[] = [];
  const selected = new Set<string>();
  for (const [index, row] of result.data.items.entries()) {
    if (index) remaining = remaining.replace(/^\s*[,;]?\s*(?:(?:y|and|e)\s+)?/, "");
    const amount = normalize(row.amount);
    const name = normalize(row.product_name);
    const options = amount
      ? [
          amount + " " + name,
          amount + " de " + name,
          amount + " di " + name,
          amount + " of " + name,
          name + " " + amount,
        ]
      : [name];
    const literal = options.find(
      (span) =>
        remaining === span ||
        (remaining.startsWith(span) && /^[,;\s]/.test(remaining.slice(span.length))),
    );
    if (!literal) return fail("not_found");
    remaining = remaining.slice(literal.length);
    const match = matchCatalog(name, products);
    if (!match.product) return fail(match.status === "ambiguous" ? "ambiguous" : "not_found");
    const p = match.product;
    if (selected.has(p.id)) return fail("ambiguous");
    const current = snapshot.find((x) => x.id === p.id);
    if (
      !current ||
      current.name !== p.name ||
      current.unit_type !== p.unit_type ||
      current.sell_price !== Math.round(p.sell_price_eur * 100)
    )
      return fail("ambiguous");
    const parsed = parseAmount(amount, p);
    if (!parsed) return fail("not_found");
    selected.add(p.id);
    items.push({ product_id: p.id, product_name: p.name, unit_type: p.unit_type, ...parsed });
  }
  if (remaining) return fail("not_found");
  return { status: "matched" as const, items };
}
