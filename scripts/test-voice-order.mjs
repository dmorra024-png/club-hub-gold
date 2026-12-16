import assert from "node:assert/strict";

// Fixture data only. The browser renders the existing checkout route, using
// the real gateway and typed tool receipts. No provider or payment is contacted.
const beverage = [
  ["Agua", 1.25, 4],
  ["Coca-Cola", 2.5, 2],
  ["Zumo de manzana", 1.2, 1],
  ["Zumo de naranja", 1.4, 1],
];
const productId = (i) => "20000000-0000-4000-8000-00000000000" + i;
export function orderFixtures(url, club) {
  const { pathname, searchParams } = url;
  if (pathname === "/rest/v1/members" && searchParams.has("member_number")) {
    assert.equal(searchParams.get("club_id"), "eq." + club);
    const numbers = searchParams.get("member_number");
    if (numbers.includes("98")) return [];
    return [{ id: club, club_id: club, member_number: "0000025" }];
  }
  if (pathname === "/rest/v1/members" && searchParams.get("id") === "eq." + club) {
    return {
      id: club,
      club_id: club,
      first_name: "Ana",
      last_name: "Prueba",
      member_number: "0000025",
      dni_number: "SYNTHETIC",
      joined_at: "2026-01-01",
      expires_at: "2099-12-31",
      birth_date: "1995-03-12",
    };
  }
  if (pathname === "/rest/v1/product_categories")
    return [{ id: club, club_id: club, name: "Bebidas", unit_type: "unit", archived: false }];
  if (pathname === "/rest/v1/products")
    return beverage.map(([name, sell_price], i) => ({
      id: productId(i),
      category_id: club,
      club_id: club,
      name,
      sell_price,
      active: true,
      stock: 100,
    }));
  if (pathname === "/rest/v1/snoop_stock_locations") {
    assert.equal(searchParams.get("club_id"), "eq." + club);
    assert.equal(searchParams.get("location"), "eq.dispensario");
    return beverage.map((entry, i) => ({ product_id: productId(i), quantity: entry[2] }));
  }
}

export async function testVoiceOrder({ gateway, page, label, club }) {
  const ask = (utterance, args) =>
    gateway.turn(page, { id: crypto.randomUUID(), name: "snoop_order_draft", args, utterance });
  const result = await ask("Apri il socio numero 98 e prepara un ordine", {
    operation: "open",
    member_number: "98",
  });
  assert.equal(result.reason, "member_not_found", JSON.stringify(result));
  const open = await ask("Apri il socio numero 25 e prepara un ordine", {
    operation: "open",
    member_number: "25",
  });
  assert.equal(open.status, "opened", JSON.stringify(open));
  assert.equal(new URL(page.url()).pathname, "/soci/" + club + "/pedido");
  const cart = page.locator("[data-voice-order]");
  const rows = cart.locator("[data-order-line]");
  const total = cart.locator("[data-order-cents]");
  assert.equal(await cart.isVisible(), true);
  assert.equal(await rows.count(), 0);
  const added = await ask("Añade dos botellas de agua y una Coca-Cola", {
    operation: "add",
    items: [
      { product: "Agua", quantity: 2 },
      { product: "Coca-Cola", quantity: 1 },
    ],
  });
  assert.equal(added.total_cents, 500, JSON.stringify(added));
  assert.equal(added.manual_confirmation_required, true);
  assert.equal(await rows.count(), 2);
  assert.equal(await total.getAttribute("data-order-cents"), "500");
  const set = await ask("Cambia las dos aguas por tres", {
    operation: "set",
    items: [{ product: "aguas", quantity: 3 }],
  });
  assert.equal(set.total_cents, 625, JSON.stringify(set));
  assert.match(await rows.nth(0).innerText(), /3 ud/);
  const remove = await ask("Quita la Coca-Cola", {
    operation: "remove",
    items: [{ product: "Coca-Cola" }],
  });
  assert.equal(remove.lines, 1, JSON.stringify(remove));
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /Agua/);
  const summary = await ask("Dimmi il totale", { operation: "total" });
  assert.equal(summary.total_cents, 375);
  assert.equal(await total.getAttribute("data-order-cents"), "375");
  assert.match(await total.innerText(), /3[,.]75/);
  const ambiguous = await ask("Añade una Coca-Cola y un zumo", {
    operation: "add",
    items: [
      { product: "Coca-Cola", quantity: 1 },
      { product: "Zumo", quantity: 1 },
    ],
  });
  assert.equal(ambiguous.reason, "ambiguous", JSON.stringify(ambiguous));
  assert.equal(await rows.count(), 1, "An ambiguous item rejects the entire patch");
  const stock = await ask("Add another two waters", {
    operation: "add",
    items: [{ product: "Agua", quantity: 2 }],
  });
  assert.equal(stock.reason, "stock", JSON.stringify(stock));
  assert.equal(await total.getAttribute("data-order-cents"), "375");
  assert.equal(await page.getByRole("checkbox").isChecked(), false);
  assert.equal(
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).isEnabled(),
    false,
  );
  await cart.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: ".sandbox/deepgram/" + label + "-order-draft.png",
    scale: "css",
    animations: "disabled",
  });
  const cancel = await ask("Annulla la bozza", { operation: "clear" });
  assert.equal(cancel.status, "cleared", JSON.stringify(cancel));
  assert.equal(await rows.count(), 0);
  assert.equal(await total.getAttribute("data-order-cents"), "0");
}
