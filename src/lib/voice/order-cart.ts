import { checkoutCents, checkoutDecimal, checkoutWeight } from "../order-checkout.ts";
import type { ReadOnlyCatalogProduct as Product } from "../read-only-catalog.ts";
import { matchCatalog } from "./catalog-match.ts";
import {
  orderArgs,
  orderFailure,
  type OrderQuery,
  type OrderRejection,
  type OrderRequest,
} from "./order-draft.ts";

export type CartLine = {
  product_id: string;
  product_name: string;
  unit_type: "gr" | "unit";
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  merma: number;
  mermaInput?: string;
};
type CartPlan =
  { ok: true; cart: CartLine[]; total: number } | (OrderRejection & { choices?: string[] });
type Limits = {
  wallet: boolean;
  aliases?: OrderRequest["aliases"];
  // The separate, manually confirmed dictation panel already applies the
  // club's configured tolerance. Never infer waste on new structured orders.
  measured?: (quantity: number) => { billed: number; merma: number };
};

/** Compute a whole reversible patch or reject it. Stock is the dispensary
 * snapshot of the mounted checkout. This code has no persistence capability. */
export function planVoiceCart(
  input: OrderQuery,
  previous: readonly CartLine[],
  products: readonly Product[],
  limits: Limits,
): CartPlan {
  const args = orderArgs.safeParse(input);
  if (!args.success) return orderFailure("quantity");
  const { operation, items } = args.data;
  if (operation === "clear") return { ok: true, cart: [], total: 0 };
  const cart = [...previous];
  const touched = new Set<string>();
  for (const [index, item] of (items ?? []).entries()) {
    const n = index + 1;
    const match = matchCatalog(item.product, products, limits.aliases);
    if (match.status === "ambiguous")
      return {
        ...orderFailure("ambiguous", n),
        choices: match.candidates.slice(0, 5).map((c) => c.name),
      };
    const product = match.product;
    if (!product) return orderFailure("not_found", n);
    const { id, unit_type: unit } = product;
    if (item.unit && item.unit !== unit) return orderFailure("quantity", n);
    if (touched.has(id)) return orderFailure("ambiguous", n);
    touched.add(id);
    const lines = cart.filter((row) => row.product_id === id);
    const existing = lines[0];
    const editing = operation === "remove" || operation === "set";
    if (editing && !existing) return orderFailure("not_in_cart", n);
    if (lines.length > 1 && (editing || unit === "unit")) return orderFailure("manual_review", n);
    if (operation === "remove") {
      cart.splice(cart.indexOf(existing), 1);
      continue;
    }
    const price = Math.round(product.sell_price_eur * 100);
    if (!Number.isSafeInteger(price) || price <= 0 || (limits.wallet && price > 10000000))
      return orderFailure("manual_review", n);
    if (
      lines.some(
        (c) =>
          c.unit_price_cents !== price || c.product_name !== product.name || c.unit_type !== unit,
      )
    )
      return orderFailure("manual_review", n);
    if (item.amount_cents !== undefined && unit !== "gr") return orderFailure("quantity", n);
    const requested = item.quantity ?? checkoutWeight(item.amount_cents!, price);
    if (!requested || (unit === "unit" && !Number.isInteger(requested)))
      return orderFailure("quantity", n);
    // A named correction must never silently change a manually measured waste.
    if (editing && (existing.merma || existing.mermaInput?.trim()))
      return orderFailure("manual_review", n);
    const measured =
      unit === "gr" && item.amount_cents === undefined ? limits.measured?.(requested) : undefined;
    const quantity =
      (measured?.billed ?? requested) +
      (!editing && unit === "unit" && existing ? existing.quantity : 0);
    const merma = measured?.merma ?? 0;
    const cents = item.amount_cents ?? checkoutCents(quantity, price);
    if (!cents || quantity > 100000 || (limits.wallet && cents > 10000000))
      return orderFailure("quantity", n);
    const row: CartLine = {
      product_id: id,
      product_name: product.name,
      unit_type: unit,
      quantity,
      unit_price_cents: price,
      line_total_cents: cents,
      merma,
    };
    // Keep independently priced weights separate to preserve exact cents.
    if (existing && (editing || unit === "unit")) cart[cart.indexOf(existing)] = row;
    else cart.push(row);
    if (cart.length > 100) return orderFailure("quantity", n);
    const reserved = cart
      .filter((c) => c.product_id === id)
      .reduce((sum, c) => sum + Math.round((c.quantity + c.merma) * 1000), 0);
    if (!Number.isFinite(product.stock) || reserved > Math.round(product.stock * 1000))
      return orderFailure("stock", n);
  }
  const total = cart.reduce((sum, c) => sum + c.line_total_cents, 0);
  if (!Number.isSafeInteger(total) || total < 0 || total > (limits.wallet ? 10000000 : 2147483647))
    return orderFailure("quantity");
  return { ok: true, cart, total };
}

// Offline support for simple dictation in the existing manual review panel.
// Never use a shared fragment or partially accept an unmatched batch.
const small: Record<string, number> = {
  medio: 0.5,
  media: 0.5,
  mezzo: 0.5,
  mezza: 0.5,
  half: 0.5,
  un: 1,
  una: 1,
  uno: 1,
  one: 1,
  a: 1,
  dos: 2,
  due: 2,
  two: 2,
  tres: 3,
  tre: 3,
  three: 3,
  cuatro: 4,
  quattro: 4,
  four: 4,
  cinco: 5,
  cinque: 5,
  five: 5,
  seis: 6,
  sei: 6,
  six: 6,
};
export function localOrderItems(
  transcript: string,
  products: readonly Product[],
  aliases: OrderRequest["aliases"],
) {
  const out: Array<{ product_id: string; quantity: number }> = [];
  const parts = transcript.trim().split(/\s+(?:y|and|e)\s+|,\s+|;\s*/i);
  if (parts.length > 20) return [];
  for (const part of parts) {
    const text = part.replace(/^(?:añade|agrega|aggiungi|add)\s+/i, "").trim();
    const prefix =
      /^(\d+(?:[.,]\d+)?|\p{L}+)\s+(?:(g|gr|gramos?|gramm[oi]|grams?)\s+)?(?:(?:de|di|of)\s+)?(.+)$/iu.exec(
        text,
      );
    const number = prefix?.[1].toLowerCase();
    const quantity = number
      ? Object.hasOwn(small, number)
        ? small[number]
        : checkoutDecimal(number, 3)
      : null;
    const explicit = quantity !== null;
    const match = matchCatalog(explicit ? prefix![3] : text, products, aliases);
    if (!match.product || (explicit && prefix![2] && match.product.unit_type !== "gr")) return [];
    const amount = !explicit ? 1 : Object.hasOwn(small, number!) ? quantity : quantity / 1000;
    if (
      amount <= 0 ||
      amount > 100000 ||
      (match.product.unit_type === "unit" && !Number.isInteger(amount))
    )
      return [];
    out.push({ product_id: match.product.id, quantity: amount });
  }
  return out;
}
