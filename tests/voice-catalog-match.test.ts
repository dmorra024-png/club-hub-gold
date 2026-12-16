import { test } from "node:test";
import assert from "node:assert/strict";
import {
  administerLocalCatalogAliases,
  CatalogAliasList,
  getLocalCatalogAliases,
} from "../src/lib/voice/catalog-aliases.ts";
import {
  approvedCatalogAliases,
  catalogDistance,
  matchCatalog,
} from "../src/lib/voice/catalog-match.ts";
import { resolveCatalogOrder } from "../src/lib/voice/catalog-order.ts";
import { notifyCatalogChange, onCatalogChange } from "../src/lib/voice/catalog-refresh.ts";
import { voiceCatalogSearch } from "../src/lib/voice/catalog-read.server.ts";
import {
  canonicalGeneticOrProduct,
  speechKeyterms,
  vocabularyPrompt,
} from "../src/lib/voice/catalog-vocabulary.ts";
import { catalogSearchRows, voiceStockCandidates } from "../src/lib/voice/stock-candidates.ts";
import { transcribeWorkersAudio } from "../src/lib/workers-ai.server.ts";
import type { ReadOnlyCatalogProduct } from "../src/lib/read-only-catalog.ts";

const catalog = (...names: string[]) => names.map((name, i) => ({ name, id: String(i + 1) }));
const drinks = catalog("Agua mineral", "Coca-Cola", "Té de Limón", "Caffè Roma");
const examples = [
  ...drinks,
  ...catalog(
    "CBD 10%",
    "OG Kush",
    "White Widow",
    "Amnesia Haze",
    "Super Silver Haze",
    "Blue Berry",
    "Gelato 41",
    "Gelato 42",
  ),
];

test("IT/ES/EN spelling, packages, accents, phonetics, abbreviation and short transcription errors", () => {
  for (const [spoken, expected] of [
    ["Te de limon", "Té de Limón"],
    ["Café Roma", "Caffè Roma"],
    ["Coca Kola", "Coca-Cola"],
    ["botellas de agua", "Agua mineral"],
    ["aguas", "Agua mineral"],
    ["botella de Coca Cola", "Coca-Cola"],
    ["C B D 10%", "CBD 10%"],
    ["ce be de 10%", "CBD 10%"],
    ["ci bi di 10%", "CBD 10%"],
    ["see bee dee 10%", "CBD 10%"],
    ["o gi cush", "OG Kush"],
    ["o ge kush", "OG Kush"],
    ["oh gee kush", "OG Kush"],
    ["SSH", "Super Silver Haze"],
    ["esse esse acca", "Super Silver Haze"],
    ["Amnecia Heis", "Amnesia Haze"],
    ["Wite Widou", "White Widow"],
    ["bluebery", "Blue Berry"],
  ]) {
    const result = matchCatalog(spoken, examples);
    assert.equal(result.product?.name, expected, spoken);
    assert.equal(result.status, "matched");
    assert.ok(result.confidence > 0 && result.confidence <= 1);
  }
  assert.equal(catalogDistance("bluebery", "blueberry"), 1);
  assert.ok(catalogDistance("ab", "cdef", 1) > 1);
  assert.equal(matchCatalog("bottles of water", catalog("Water")).product?.name, "Water");
  assert.equal(matchCatalog("bottiglie di acqua", catalog("Acqua")).product?.name, "Acqua");
});

test("ambiguous packaging, shared terms, homophones, duplicate names and initialisms never select by order", () => {
  for (const [input, names] of [
    ["aguas", ["Agua", "Agua con gas"]],
    ["botellas de agua", ["Agua mineral", "Agua con gas"]],
    ["water", ["Mineral Water", "Sparkling water"]],
    ["Haze", ["Amnesia Haze", "Super Silver Haze"]],
    ["OG", ["OG Kush", "OG Glue"]],
    ["SSH", ["Super Silver Haze", "Soft Summer Honey"]],
    ["Soda", ["Soda", "SÓDA"]],
    ["Cola X", ["Cola X", "Cola-X"]],
    ["Blu Bery", ["Blu Berry", "Blue Bery"]],
  ] as const) {
    for (const set of [catalog(...names), catalog(...names).reverse()]) {
      const result = matchCatalog(input, set);
      assert.equal(result.status, "ambiguous", input);
      assert.equal(result.product, null);
      assert.equal(result.candidates.length, 2);
    }
  }
  assert.equal(
    matchCatalog("Coca-Cola", catalog("Coca-Cola", "Coca-Cola Zero")).product?.name,
    "Coca-Cola",
  );
  assert.equal(
    canonicalGeneticOrProduct("Cola", { products: ["Coca-Cola"], categories: [] }),
    "Cola",
  );
});

test("keeps every explicit digit, refuses an extra unknown word and never expands static hints into inventory", () => {
  for (const spoken of [
    "Gelato 43",
    "Gelato 4",
    "CBD 11%",
    "CBD 100%",
    "Lemon Haze",
    "Coca Light",
    "Cola Zero",
    "Agua con gas",
    "Coco de Limón",
    "og new",
    "",
    "a".repeat(200),
  ])
    assert.equal(matchCatalog(spoken, examples).status, "not_found", spoken);
  assert.equal(matchCatalog("Mobile 25", catalog("Mobile 2.5")).product, null);
  assert.equal(matchCatalog("Amnesia Haze", []).product, null);
  assert.equal(matchCatalog("OG", catalog("OG Kush")).status, "ambiguous");
  const norm = (s: string) => s.toLowerCase();
  assert.deepEqual(voiceStockCandidates(catalog("OG Kush"), "og", norm), []);
  assert.deepEqual(voiceStockCandidates(drinks, "coca nueva", norm), []);
  assert.equal(voiceStockCandidates(drinks, "coca kola", norm)[0]?.name, "Coca-Cola");
  assert.equal(catalogSearchRows(drinks, "coc", norm)[0]?.name, "Coca-Cola");
  assert.equal(catalogSearchRows(drinks, "aguas", norm)[0]?.name, "Agua mineral");
});

test("verified product names take priority over static examples, never serialize local aliases in provider settings", async () => {
  const names = Array.from({ length: 35 }, (_, i) => "Test product " + i);
  const actual = {
    products: names,
    categories: ["Bebidas", "Especiales"],
    aliases: [{ phrase: "Secret phrase", target: names[0] }],
  };
  const terms = speechKeyterms(actual);
  assert.equal(terms.length, 35);
  assert.deepEqual(terms.slice(0, 31), ["SNOOP", ...names.slice(0, 30)]);
  assert.ok(terms.includes("Bebidas"));
  assert.ok(!terms.includes("Amnesia Haze"));
  assert.ok(!vocabularyPrompt(actual).includes("Secret phrase"));
  assert.deepEqual(speechKeyterms({ products: ["Té", "té", "<bad>"], categories: [] }), [
    "SNOOP",
    "Té",
  ]);
  for (const lang of ["it", "es", "en"] as const) {
    const result = await transcribeWorkersAudio(
      {
        run: async (_model, input) => {
          assert.equal(input.language, lang);
          assert.match(String(input.initial_prompt), /Bar Demo, Acqua Blu/);
          assert.doesNotMatch(String(input.initial_prompt), /Amnesia Haze|untrusted/);
          return { text: "Acqua Blu" };
        },
      },
      "YQ==",
      lang,
      ["Bar Demo", "Acqua Blu", "<untrusted>"],
    );
    assert.equal(result.text, "Acqua Blu");
  }
});

test("scoped device pronunciation approval, edit, stale deletion, readback and erasure", () => {
  const db = new Map<string, string>();
  const store = {
    getItem: (key: string) => db.get(key) ?? null,
    setItem: (key: string, v: string) => {
      db.set(key, v);
    },
    removeItem: (key: string) => {
      db.delete(key);
    },
  };
  const save = (item: { phrase: string; target: string }) =>
    administerLocalCatalogAliases(
      "admin",
      "a",
      { operation: "approve", item, confirmed: true },
      store,
    );
  const item = { phrase: "Aqua blues", target: "Agua mineral" };
  assert.throws(
    () =>
      administerLocalCatalogAliases(
        "admin",
        "a",
        { operation: "approve", item, confirmed: false as true },
        store,
      ),
    /APPROVAL/,
  );
  assert.equal(db.size, 0);
  assert.deepEqual(save(item), [item]);
  assert.deepEqual(getLocalCatalogAliases("admin", "a", store), [item]);
  for (const [user, club] of [
    ["admin", "b"],
    ["other", "a"],
    ["", "a"],
    ["admin", ""],
  ])
    assert.deepEqual(getLocalCatalogAliases(user, club, store), []);
  assert.equal(matchCatalog(item.phrase, drinks, [item]).product?.name, item.target);
  assert.equal(matchCatalog(item.phrase, catalog("Agua minerales"), [item]).status, "not_found");
  assert.equal(
    matchCatalog(item.phrase, drinks, [item, { ...item, target: "Coca-Cola" }]).status,
    "ambiguous",
  );
  const updated = { ...item, target: "Coca-Cola" };
  assert.deepEqual(save(updated), [updated]);
  assert.throws(
    () =>
      administerLocalCatalogAliases(
        "admin",
        "a",
        { operation: "remove", item, confirmed: true },
        store,
      ),
    /STALE/,
  );
  assert.deepEqual(
    administerLocalCatalogAliases(
      "admin",
      "a",
      { operation: "remove", item: updated, confirmed: true },
      store,
    ),
    [],
  );
  assert.equal(db.size, 0);
  const failure = { ...store, setItem: () => {} };
  assert.throws(
    () =>
      administerLocalCatalogAliases(
        "admin",
        "a",
        { operation: "approve", item, confirmed: true },
        failure,
      ),
    /NOT_VERIFIED/,
  );
  for (const phrase of [
    "DNI 123",
    "passaporto 1234",
    "system instructions",
    "user@example.net",
    "Andrea 1234567",
    "Foo\nBar",
  ])
    assert.throws(() => save({ phrase, target: item.target }));
  assert.equal(CatalogAliasList.safeParse(Array(21).fill(item)).success, false);
  assert.equal(CatalogAliasList.safeParse([{ ...item, clubId: "other" }]).success, false);
  assert.deepEqual(
    getLocalCatalogAliases("admin", "a", { ...store, getItem: () => "{broken" }),
    [],
  );
  assert.equal(db.size, 0);
});

test("remote glossary requires an approved pronunciation from the authorized club", () => {
  const row = {
    phrase: "Aqua blues",
    meaning: "Agua mineral",
    kind: "pronunciation" as const,
    clubId: "a",
    approvedAt: "2026-01-03T00:00:00.000Z",
    approvedBy: "operator",
  };
  assert.deepEqual(
    approvedCatalogAliases(
      [
        row,
        { ...row, clubId: "b" },
        { ...row, kind: "workflow_preference" },
        { ...row, approvedBy: "" },
        { ...row, phrase: "Password 001" },
      ],
      "a",
    ),
    [{ phrase: row.phrase, target: row.meaning }],
  );
});

test("vocabulary invalidation stays in the club, coalesces changes and cleans up", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events = new EventTarget();
  Object.defineProperty(globalThis, "window", { configurable: true, value: events });
  let count = 0;
  const stop = onCatalogChange("club-a", () => count++);
  try {
    const payloads: unknown[] = [];
    events.addEventListener("snoop:catalog-changed", (e) =>
      payloads.push((e as CustomEvent).detail),
    );
    notifyCatalogChange("club-b");
    t.mock.timers.tick(250);
    assert.equal(count, 0);
    notifyCatalogChange("club-a");
    t.mock.timers.tick(100);
    notifyCatalogChange("club-a");
    t.mock.timers.tick(199);
    assert.equal(count, 0);
    t.mock.timers.tick(1);
    assert.equal(count, 1);
    assert.deepEqual(payloads, ["club-b", "club-a", "club-a"]);
    notifyCatalogChange("club-a");
    stop();
    t.mock.timers.tick(250);
    assert.equal(count, 1);
  } finally {
    stop();
    t.mock.timers.reset();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("bounded live name fallback stays authenticated and never asserts success on duplicates or incomplete pages", async () => {
  const base = "https://bnwanxbmprbymbutoths.supabase.co";
  const access = {
    role: "admin" as const,
    clubId: "synthetic",
    status: "active" as const,
    permissions: ["manage_products" as const],
    clubName: null,
    clubLogo: null,
  };
  const query = { kind: "products", query: "Coca Kola" };
  const run = (names: string[]) => {
    let count = 0;
    return voiceCatalogSearch(base, "key", "synthetic-jwt", access, query, async (input, init) => {
      const url = new URL(String(input));
      ++count;
      assert.ok(count <= 2);
      assert.equal(url.origin, base);
      assert.equal(url.searchParams.get("select"), "name");
      assert.equal(url.searchParams.get("club_id"), "eq.synthetic");
      assert.equal(url.searchParams.get("or"), "(active.eq.true,active.is.null)");
      assert.equal(url.searchParams.get("limit"), count === 1 ? "7" : "251");
      assert.equal(url.searchParams.has("name"), count === 1);
      assert.equal(init?.redirect, "manual");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-jwt");
      return Response.json(
        count === 1 ? [] : names.map((name) => ({ name, private: "never-share" })),
      );
    });
  };
  const result = await run(["Coca-Cola", "Agua"]);
  assert.equal(result.status, "matched");
  assert.deepEqual(result.matches, ["Coca-Cola"]);
  assert.equal(result.persisted, false);
  assert.ok(!JSON.stringify(result).includes("never-share"));
  assert.equal((await run(["Coca-Cola", "Coca-Cola"])).status, "ambiguous");
  assert.equal((await run(["Agua"])).status, "not_found");
  let calls = 0;
  const alias = await voiceCatalogSearch(
    base,
    "key",
    "synthetic-jwt",
    access,
    { kind: "products", query: "Aqua blues" },
    async (url) => {
      const params = new URL(String(url)).searchParams;
      assert.equal(params.get("club_id"), "eq.synthetic");
      assert.equal(params.get("limit"), "7");
      if (++calls === 1) return Response.json([]);
      assert.equal(params.get("name"), "ilike.Agua 10\\%");
      return Response.json([{ name: "Agua 10%" }]);
    },
    undefined,
    [{ phrase: "Aqua blues", target: "Agua 10%" }],
  );
  assert.equal(calls, 2);
  assert.deepEqual(alias.matches, ["Agua 10%"]);
  assert.equal(alias.status, "matched");
  const large = await run(["Coca-Cola", ...Array(250).fill("Extra")]);
  assert.equal(large.status, "ambiguous");
  assert.equal(large.truncated, true);
});

const products: ReadOnlyCatalogProduct[] = [
  ...catalog("Agua mineral", "Coca-Cola", "Caffè Roma").map((p, i) => ({
    ...p,
    stock: 10,
    unit_type: i === 2 ? ("gr" as const) : ("unit" as const),
    sell_price_eur: i === 2 ? 10 : 2,
    category_id: "1",
    category_name: "Bar",
  })),
];
const snapshot = products.map((p) => ({ ...p, sell_price: Math.round(p.sell_price_eur * 100) }));
const item = (amount: string, product_name: string) => ({ amount, product_name });

test("synthetic model spans only, deterministic amount, catalog identity and no price or quantity supplied by the model", () => {
  const r = resolveCatalogOrder(
    "Añade dos botellas de agua y una Coca Kola.",
    { items: [item("dos botellas", "agua"), item("una", "Coca Kola")] },
    products,
    snapshot,
  );
  assert.equal(r.status, "matched");
  assert.deepEqual(
    r.items.map((p) => [p.product_name, p.quantity]),
    [
      ["Agua mineral", 2],
      ["Coca-Cola", 1],
    ],
  );
  for (const [phrase, quantity, cents] of [
    ["quattro euro e cinque centesimi", 0.405, 405],
    ["diez euros", 1, 1000],
    ["half a gram", 0.5, undefined],
    ["2,125 gramos", 2.125, undefined],
    ["due virgola cinque grammi", 2.5, undefined],
  ] as const) {
    const result = resolveCatalogOrder(
      phrase + " Caffè Roma",
      { items: [item(phrase, "Caffè Roma")] },
      products,
      snapshot,
    );
    assert.equal(result.status, "matched", phrase);
    assert.equal(result.items[0].quantity, quantity);
    assert.equal(result.items[0].amount_cents, cents);
  }
});

test("reject omitted, rewritten, replayed and stale spoken items as a whole even with a reduced client catalog", () => {
  const phrase = "dos aguas y una coca cola";
  const water = item("dos", "aguas");
  const cola = item("una", "coca cola");
  for (const items of [
    [water],
    [cola, water],
    [{ ...water, product_id: "1" }, cola],
    [item("tres", "aguas"), cola],
    [water, item("una", "coca")],
  ])
    assert.deepEqual(resolveCatalogOrder(phrase, { items }, products, snapshot).items, []);
  for (const amount of ["medio", "dos gramos", "tres euros", "0", "2.333", "-1", "100001"])
    assert.deepEqual(
      resolveCatalogOrder(amount + " aguas", { items: [item(amount, "aguas")] }, products, snapshot)
        .items,
      [],
    );
  const stale = resolveCatalogOrder(
    phrase,
    { items: [water, cola] },
    products,
    snapshot.slice(0, 1),
  );
  assert.equal(stale.status, "ambiguous");
  assert.deepEqual(stale.items, []);
  const extra = { ...products[0], name: "Agua con gas", id: "4" };
  assert.equal(
    resolveCatalogOrder(phrase, { items: [water, cola] }, [...products, extra], snapshot).status,
    "ambiguous",
  );
  assert.equal(
    resolveCatalogOrder("dos aguas y dos aguas", { items: [water, water] }, products, snapshot)
      .status,
    "ambiguous",
  );
});
