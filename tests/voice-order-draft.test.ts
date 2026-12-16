import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_ACCESS, type AccountAccess } from "../src/lib/access-context.ts";
import type { ReadOnlyCatalogProduct } from "../src/lib/read-only-catalog.ts";
import { applicationPorts, voiceOwner } from "../src/lib/voice/application-ports.ts";
import { localOrderItems, planVoiceCart, type CartLine } from "../src/lib/voice/order-cart.ts";
import {
  canDraftOrder,
  orderArgs,
  orderReply,
  orderRequest,
  type OrderQuery,
  type OrderRequest,
  type OrderResult,
} from "../src/lib/voice/order-draft.ts";
import { handleOrderDraft } from "../src/lib/voice/order-draft-port.ts";

const club = crypto.randomUUID();
const member = { club_id: club, id: crypto.randomUUID(), member_number: "0000025" };
const access: AccountAccess = {
  ...EMPTY_ACCESS,
  role: "admin",
  clubId: club,
  status: "active",
  permissions: ["manage_members", "use_cash"],
};
const operator = voiceOwner(crypto.randomUUID(), club);
const card = "/soci/" + member.id;
const order = card + "/pedido";
function product(
  name: string,
  sell_price_eur: number,
  stock: number,
  unit_type: "unit" | "gr" = "unit",
): ReadOnlyCatalogProduct {
  return {
    name,
    sell_price_eur,
    stock,
    unit_type,
    id: crypto.randomUUID(),
    category_id: club,
    category_name: "Test",
  };
}
const products = [
  product("Agua", 1.25, 4),
  product("Coca-Cola", 2.5, 2),
  product("Zumo de naranja", 1.25, 1),
  product("Zumo de manzana", 1.4, 1),
  product("Té", 12.49, 3.555, "gr"),
];
const additions: OrderQuery = {
  operation: "add",
  items: [
    { product: "Agua", quantity: 2 },
    { product: "Coca-Cola", quantity: 1 },
  ],
};
function plan(query: OrderQuery, cart: CartLine[] = []) {
  return planVoiceCart(query, cart, products, { wallet: false });
}
function accepted(query: OrderQuery, cart: CartLine[] = []) {
  const r = plan(query, cart);
  assert.ok(r.ok, JSON.stringify(r));
  return r;
}
function rejected(query: OrderQuery, cart: CartLine[] = []) {
  const r = plan(query, cart);
  assert.ok(!r.ok);
  return r;
}
function request(query: OrderQuery = { operation: "open", member_number: "25" }): OrderRequest {
  return { type: "AppOrderDraft", id: crypto.randomUUID(), query };
}
const opened: OrderResult = {
  ok: true,
  status: "opened",
  lines: 0,
  total_cents: 0,
  unit: "EUR",
  discount: "none",
  manual_confirmation_required: true,
  persisted: false,
};
function reason(r: OrderResult) {
  assert.ok(!r.ok);
  return r.reason;
}
test("SNOOP order scope requires one active club administrator with both permissions", () => {
  assert.equal(canDraftOrder(access), true);
  for (const patch of [
    { role: "collaborator" },
    { role: "super_admin" },
    { permissions: ["use_cash"] },
    { permissions: ["manage_members"] },
    { status: "expired" },
    { clubId: null },
  ] as Partial<AccountAccess>[])
    assert.equal(canDraftOrder({ ...access, ...patch }), false);
});
test("reject injected payment, prices, IDs, discounts, imprecise weights and unsupported operations", () => {
  for (const query of [
    { operation: "pay" },
    { operation: "checkout" },
    { operation: "open", member_number: "25,26" },
    { operation: "open", member_id: member.id },
    { operation: "open", club_id: club },
    { operation: "clear", confirmed: true },
    { operation: "add" },
    { operation: "remove", items: [{ product: "Agua", quantity: 1 }] },
    ...[
      { price: 0 },
      { amount_cents: 200 },
      { discount: 10 },
      { product_id: "1" },
      { quantity: 0 },
      { quantity: -1 },
      { quantity: 1.2345 },
      { quantity: 1e-8 },
      { quantity: "1kg" },
      { quantity: Infinity },
    ].map((patch) => ({ operation: "add", items: [{ product: "Agua", quantity: 1, ...patch }] })),
  ])
    assert.equal(orderArgs.safeParse(query).success, false, JSON.stringify(query));
  assert.equal(
    orderArgs.parse({ operation: "set", items: [{ product: "Té", quantity: "0,075" }] }).items?.[0]
      .quantity,
    0.075,
  );
  assert.equal(orderRequest.safeParse({ ...request(), user_id: "hidden" }).success, false);
  for (const field of [
    { persisted: true },
    { manual_confirmation_required: false },
    { memberId: member.id },
    { name: "Ana" },
    { total_cents: 1.12 },
  ]) {
    assert.equal(
      orderReply.safeParse({
        type: "AppOrderDraftResult",
        id: crypto.randomUUID(),
        result: { ...opened, ...field },
      }).success,
      false,
    );
  }
});
test("multi-item add, correction, total, removal and discard are reversible and never mutate inputs", () => {
  const initial = accepted(additions);
  assert.equal(initial.total, 500);
  const updated = accepted(
    { operation: "set", items: [{ product: "aguas", quantity: 3 }] },
    initial.cart,
  );
  assert.equal(initial.cart[0].quantity, 2);
  assert.equal(updated.total, 625);
  assert.equal(updated.cart[1], initial.cart[1]);
  const removed = accepted(
    { operation: "remove", items: [{ product: "Coca Cola" }] },
    updated.cart,
  );
  assert.equal(removed.cart.length, 1);
  assert.equal(accepted({ operation: "total" }, removed.cart).total, 375);
  assert.deepEqual(accepted({ operation: "clear" }, removed.cart).cart, []);
  assert.equal(products[0].stock, 4);
});
test("whole batch fails on ambiguity, duplicate line, missing item or insufficient dispensary stock", () => {
  const initial = accepted(additions);
  for (const [product, quantity, expected] of [
    ["Zumo", 1, "ambiguous"],
    ["Agua", 1, "ambiguous"],
    ["Naranja mecánica", 1, "not_found"],
    ["Coca-Cola", 2, "stock"],
  ] as const) {
    const failure = rejected(
      {
        operation: "add",
        items: [
          { product: "Agua", quantity: 1 },
          { product, quantity },
        ],
      },
      initial.cart,
    );
    assert.equal(failure.item, 2);
    assert.equal(failure.reason, expected);
    assert.equal(initial.cart[0].quantity, 2);
    if (expected === "ambiguous" && product === "Zumo") assert.equal(failure.choices?.length, 2);
  }
  assert.equal(
    rejected({ operation: "remove", items: [{ product: "Agua" }] }).reason,
    "not_in_cart",
  );
  assert.equal(
    rejected({ operation: "set", items: [{ product: "Agua", quantity: 5 }] }, initial.cart).reason,
    "stock",
  );
});
test("integer units, exact price requests by weight, manual waste and stock in thousandths", () => {
  for (const item of [
    { quantity: 1.5 },
    { quantity: 1, unit: "gr" as const },
    { amount_cents: 799 },
  ])
    assert.equal(
      rejected({ operation: "add", items: [{ product: "Agua", ...item }] }).reason,
      "quantity",
    );
  const amount = accepted({ operation: "add", items: [{ product: "Té", amount_cents: 405 }] });
  assert.equal(amount.cart[0].quantity, 0.324);
  assert.equal(amount.total, 405);
  const add = accepted(
    { operation: "add", items: [{ product: "Té", quantity: 3.231 }] },
    amount.cart,
  );
  assert.equal(add.cart.length, 2);
  assert.equal(
    rejected({ operation: "remove", items: [{ product: "Té" }] }, add.cart).reason,
    "manual_review",
  );
  const manual = [{ ...amount.cart[0], merma: 0.001, mermaInput: "0,001" }];
  assert.equal(
    rejected({ operation: "add", items: [{ product: "Té", quantity: 3.231 }] }, manual).reason,
    "stock",
  );
  assert.equal(
    rejected({ operation: "set", items: [{ product: "Té", quantity: 0.5 }] }, manual).reason,
    "manual_review",
  );
  assert.equal(manual[0].mermaInput, "0,001");
});
test("local review panel respects full product names, scoped aliases and ambiguity", () => {
  assert.deepEqual(localOrderItems("dos botellas de agua y una Coca-Cola", products, []), [
    { product_id: products[0].id, quantity: 2 },
    { product_id: products[1].id, quantity: 1 },
  ]);
  assert.deepEqual(localOrderItems("medio gramo de té", products, []), [
    { product_id: products[4].id, quantity: 0.5 },
  ]);
  assert.deepEqual(localOrderItems("dos aguas y un zumo", products, []), []);
  assert.deepEqual(localOrderItems("two blues", products, [{ phrase: "blues", target: "Agua" }]), [
    { product_id: products[0].id, quantity: 2 },
  ]);
  assert.deepEqual(localOrderItems("two blues", products, []), []);
});
type Opt = Parameters<typeof handleOrderDraft>[1];
function options(start: string = "/") {
  let path = start;
  const paths: string[] = [];
  const opts: Opt = {
    owner: operator,
    access,
    current: () => true,
    path: () => path,
    navigate: async (to) => {
      paths.push(to);
      path = to;
    },
    lookup: async (clubId, numbers) => {
      assert.equal(clubId, club);
      assert.deepEqual(numbers, ["25", "0000025"]);
      return { data: [member], error: undefined };
    },
  };
  return { opts, paths };
}
test("exact number opens the verified member card first and receipt confirms only the mounted cart", async () => {
  const { opts, paths } = options();
  let handled = 0;
  const snapshot = () => ({ memberId: member.id });
  const offCard = applicationPorts.register(operator, "member.sections", {
    snapshot,
    ready: () => opts.path() === card,
  });
  const offCart = applicationPorts.register(operator, "order.draft", {
    snapshot,
    ready: () => opts.path() === order,
    order: () => {
      handled++;
      return opened;
    },
  });
  try {
    const msg = request();
    const [first, replay] = await Promise.all([
      handleOrderDraft(msg, opts),
      handleOrderDraft(msg, opts),
    ]);
    assert.deepEqual(first.result, opened);
    assert.equal(reason(replay.result), "stale");
    assert.equal(reason((await handleOrderDraft(msg, opts)).result), "stale");
    assert.equal(handled, 1);
    assert.deepEqual(paths, [card, order]);
    const receipt = JSON.stringify(first);
    for (const value of [member.id, member.club_id, member.member_number])
      assert.equal(receipt.includes(value), false);
  } finally {
    offCart();
    offCard();
  }
});
test("no route changes on duplicate numbers, wrong club, missing permissions, cancelled turn or wrong member", async () => {
  const { opts, paths } = options();
  for (const [data, error, expected] of [
    [[], undefined, "member_not_found"],
    [[member, { ...member, member_number: "25" }], undefined, "member_ambiguous"],
    [[{ ...member, club_id: crypto.randomUUID() }], undefined, "unverified"],
    [[{ ...member, member_number: "26" }], undefined, "unverified"],
    [null, "42501", "permission"],
    [null, "503", "unavailable"],
  ] as [(typeof member)[] | null, string | undefined, string][]) {
    const answer = await handleOrderDraft(request(), {
      ...opts,
      lookup: async () => ({ data, error }),
    });
    assert.equal(reason(answer.result), expected);
  }
  assert.equal(
    reason((await handleOrderDraft(request(), { ...opts, access: EMPTY_ACCESS })).result),
    "permission",
  );
  assert.equal(
    reason((await handleOrderDraft(request(), { ...opts, current: () => false })).result),
    "stale",
  );
  assert.equal(
    reason(
      (
        await handleOrderDraft(request(), {
          ...opts,
          path: () => "/soci/" + crypto.randomUUID() + "/pedido",
        })
      ).result,
    ),
    "stale",
  );
  const another = "/soci/" + crypto.randomUUID() + "/pedido";
  assert.equal(
    reason((await handleOrderDraft(request(), { ...opts, path: () => another })).result),
    "wrong_member",
  );
  assert.equal(
    reason((await handleOrderDraft(request({ operation: "total" }), opts)).result),
    "member_required",
  );
  assert.equal(
    reason((await handleOrderDraft(request(), { ...opts, path: () => "/soci/nuovo" })).result),
    "draft_busy",
  );
  assert.deepEqual(paths, []);
});
test("refuses a stale cart, parallel operation and unauthorized owner after a route change", async () => {
  const { opts, paths } = options(order);
  let edits = 0;
  const off = applicationPorts.register(operator, "order.draft", {
    snapshot: () => ({ memberId: crypto.randomUUID() }),
    order: () => {
      edits++;
      return opened;
    },
  });
  try {
    const [first, second] = await Promise.all([
      handleOrderDraft(request(additions), opts),
      handleOrderDraft(request(additions), opts),
    ]);
    assert.equal(reason(first.result), "unverified");
    assert.equal(reason(second.result), "draft_busy");
    const wrongClub = voiceOwner(crypto.randomUUID(), crypto.randomUUID());
    assert.equal(
      reason((await handleOrderDraft(request(additions), { ...opts, owner: wrongClub })).result),
      "permission",
    );
    assert.equal(edits, 0);
    assert.deepEqual(paths, []);
  } finally {
    off();
  }
});

test("opening an order preserves pending member and product edits", async () => {
  const { opts, paths } = options(card);
  const closeCard = applicationPorts.register(operator, "member.sections", {
    snapshot: () => ({ memberId: member.id }),
  });
  const closeEdit = applicationPorts.register(operator, "member.edit", {
    ready: () => true,
    baseline: () => ({ city: "Palma" }),
    snapshot: () => ({ city: "Madrid" }),
  });
  try {
    assert.equal(reason((await handleOrderDraft(request(), opts)).result), "draft_busy");
  } finally {
    closeEdit();
    closeCard();
  }
  for (const name of ["category.form", "product.form", "member.form"]) {
    const closeForm = applicationPorts.register(operator, name, {
      snapshot: () => ({ name: "Test" }),
    });
    try {
      assert.equal(
        reason((await handleOrderDraft(request(), { ...opts, path: () => "/productos" })).result),
        "draft_busy",
      );
    } finally {
      closeForm();
    }
  }
  assert.deepEqual(paths, []);
});
