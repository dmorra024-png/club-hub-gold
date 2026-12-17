import { test } from "node:test";
import assert from "node:assert/strict";
import { matchCatalog } from "../src/lib/voice/catalog-match.ts";
import { voiceCatalogSearch } from "../src/lib/voice/catalog-read.server.ts";
import { currentProject } from "../src/lib/voice/project.server.ts";
import { voiceStockCandidates } from "../src/lib/voice/stock-candidates.ts";
import { planVoiceCart } from "../src/lib/voice/order-cart.ts";
import type { ReadOnlyCatalogProduct } from "../src/lib/read-only-catalog.ts";

const catalog = (...names: string[]) => names.map((name, i) => ({ id: String(i), name }));

test("multilingual drink words request a choice and never become a draft by translation", () => {
  for (const [spoken, local] of [
    ["acqua", "Agua Natural"],
    ["bottles of water", "Acqua frizzante"],
    ["botellas de cerveza", "Birra chiara"],
    ["succo", "Orange juice"],
    ["caffè", "Black coffee"],
    ["café", "Caffè freddo"],
  ]) {
    const products = catalog(local);
    const result = matchCatalog(spoken, products);
    assert.equal(result.status, "ambiguous", spoken);
    assert.equal(result.product, null);
    assert.deepEqual(result.candidates, products);
    assert.deepEqual(
      voiceStockCandidates(products, spoken, (v) => v),
      [],
    );
    const cart = planVoiceCart(
      { operation: "add", items: [{ product: spoken, quantity: 1 }] },
      [],
      products as ReadOnlyCatalogProduct[],
      { wallet: false },
    );
    assert.deepEqual(cart.ok ? null : cart.reason, "ambiguous");
  }
  const drinks = catalog("Agua Natural", "Agua con gas", "Watermelon");
  for (const utterance of ["acque", "water", "bottiglie di acqua"]) {
    const result = matchCatalog(utterance, drinks);
    assert.equal(result.status, "ambiguous");
    assert.deepEqual(result.candidates, drinks.slice(0, 2));
  }
  assert.equal(matchCatalog("water 50", drinks).status, "not_found");
  assert.equal(
    matchCatalog("acqua", drinks, [{ phrase: "acqua", target: "Agua Natural" }]).product,
    drinks[0],
  );
  assert.equal(
    matchCatalog("water", drinks, [{ phrase: "water", target: "Missing" }]).status,
    "not_found",
  );
});

test("near vowel variants suggest whole labels without selecting for stock or sales", () => {
  const products = catalog("Limón Oro", "Limón Verde", "Limón Oro 2", "Lima Oro");
  const result = matchCatalog("Lemon Ore", products);
  assert.deepEqual(result.candidates, [products[0]]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.product, null);
  assert.deepEqual(
    voiceStockCandidates(products, "lemon ore", (v) => v),
    [],
  );
  assert.equal(matchCatalog("Lemon Ore 3", products).status, "not_found");
  assert.equal(matchCatalog("Lemon Ore Plus", products).status, "not_found");
  assert.equal(matchCatalog("Lamon Para", products).status, "not_found");
  assert.equal(matchCatalog("Lemon Ore", catalog("Limon Oro", "Limon Ori")).candidates.length, 2);
  assert.equal(
    matchCatalog("Lemon Ore", catalog("Lemon Ore", "Limón Oro")).product?.name,
    "Lemon Ore",
  );
});

test("authorized names-only fallback carries uncertainty to the application", async () => {
  const access = {
    role: "admin",
    status: "active",
    permissions: ["manage_products"],
    clubId: "A",
    clubName: null,
    clubLogo: null,
  } as const;
  let calls = 0;
  const result = await voiceCatalogSearch(
    "https://" + currentProject() + ".supabase.co",
    "synthetic",
    "test-token",
    { ...access, permissions: [...access.permissions] },
    { query: "Lemon Ore", kind: "products" },
    async (input) => {
      const q = new URL(String(input)).searchParams;
      assert.equal(q.get("club_id"), "eq.A");
      assert.equal(q.get("select"), "name");
      calls++;
      return Response.json(q.has("name") ? [] : [{ name: "Limón Oro" }]);
    },
  );
  assert.equal(calls, 2);
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.matches, ["Limón Oro"]);
  assert.equal(result.persisted, false);
});
