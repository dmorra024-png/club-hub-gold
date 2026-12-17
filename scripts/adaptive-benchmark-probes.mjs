// Fixed component oracles. They never enter planTurn or SessionBridge.
// Structured fixtures deliberately test the layer BELOW speech/model extraction.
import { isDeepStrictEqual as same } from "node:util";
const nav = [
  "member_create",
  "cash",
  "expenses",
  "membership_fees",
  null,
  "home",
  "collaborators",
  "warehouse",
  "member_import",
  "suppliers",
  "categories",
  "activity",
  "profile",
  "access_control",
  "discounts",
  "reports",
  "product_create",
  "settings",
  "access_control",
  "personalizations",
];
const locales = "es it it it en it it es en es es es es es en en en en es en".split(" ");
const expectedFields = {
  21: { first_name: "Alessandro", last_name: "De Santis" },
  22: { first_name: "Giada", last_name: "Neri-López" },
  23: { first_name: "Anna Maria" },
  25: { address: "Via Roma 14", city: "Parma" },
  26: { birth_date: "1991-05-14" },
  27: { first_name: "Sara", last_name: "del Río" },
  28: { city: "Las Palmas" },
  29: { last_name: "O'Neill" },
  30: { first_name: "Jean-Paul" },
  32: { address: "calle Sol 5, piso 3" },
  34: { first_name: "Jon" },
  35: { last_name: "García Márquez" },
  36: { city: "New York" },
  37: { first_name: "Lia" },
  38: { email: "max_lee@example.org" },
  39: { last_name: "Nguyễn" },
  40: { first_name: "Amal" },
};
// Contiguous annotated text spans from the original synthetic utterances.
// Exact unit assertions do not award a pass for choosing the field or parsing
// a full sentence. Null in S060 is specifically rejection of the amount.
const operands = [
  ["quantity", "milleduecento", 1200],
  ["quantity", "dodicimila", 12000],
  ["money", "milleduecentocinquanta euro", 125000],
  ["money", "Due virgola cinque euro", 250],
  ["quantity", "Zero virgola settantacinque", 0.75],
  ["money", "Quattro euro e cinque centesimi", 405],
  ["percentage", "Dodici e mezzo per cento", 12.5],
  ["money", "doscientos euros", 20000],
  ["member", "cero cero veinticinco", "0025"],
  ["phone", "más treinta y cuatro, seis cero uno cero cero cero uno dos tres", "+34601000123"],
  ["digits", "cero siete cero cero uno", "07001"],
  ["money", "1.200,50 euros", 120050],
  ["percentage", "cero coma cero cinco por ciento", 0.05],
  ["money", "1,200.50 euros", 120050],
  ["money", "1200.50", 120050],
  ["quantity", "one thousand and two", 1002],
  ["quantity", "Two point zero zero five", 2.005],
  ["money", "One euro and one cent", 101],
  ["dni_number", "X zero zero five B", "X005B"],
  ["money", "1.234", null],
];
const products = [
  ["Agua Natural", 1.5, 8],
  ["Agua con gas", 1.8, 4],
  ["Coca-Cola", 2, 12],
  ["Cola Zero", 2.2, 6],
  ["ABC"],
  ["ABX"],
  ["Limón Oro"],
  ["Tea", 10, 1.25],
].map(([name, sell_price_eur, stock], i) => ({
  id: "P" + (i + 1),
  name,
  stock,
  sell_price_eur,
  unit_type: i === 7 ? "kg" : "unit",
}));
const aliases = [{ phrase: "Still water", target: "Agua Natural" }];
const queries = {
  66: ["acqua", "ambiguous:P1,P2"],
  67: ["A B C", "matched:P5"],
  70: ["limón oro", "matched:P7"],
  71: ["Agua Natural", "matched:P1"],
  72: ["cola", "ambiguous:P3,P4"],
  75: ["Lemon Ore", ["matched:P7", "ambiguous:P7"]],
  76: ["Cola Zero", "matched:P4"],
  77: ["still water", "matched:P1"],
  78: ["Northern Comet", "not_found:"],
  79: ["ABX", "matched:P6"],
};
const add = (...items) => ({
  operation: "add",
  items: items.map(([id, quantity]) => ({ product: products[id - 1].name, quantity })),
});
const orderCases = {
  101: [[add([1, 2], [3, 1])], "500:P1=2,P3=1"],
  102: [[add([1, 2]), { ...add([1, 3]), operation: "set" }], "450:P1=3"],
  103: [
    [add([1, 3], [3, 1]), { operation: "remove", items: [{ product: "Coca-Cola" }] }],
    "450:P1=3",
  ],
  104: [[add([1, 9])], "stock:"],
  105: [[{ operation: "add", items: [{ product: "acqua", quantity: 2 }] }], "ambiguous:"],
  106: [[add([3, 2]), { operation: "clear" }], "0:"],
  107: [[{ operation: "add", items: [{ product: "cola", quantity: 1 }] }], "ambiguous:"],
  108: [[add([1, 2], [2, 1]), { operation: "total" }], "480:P1=2,P2=1"],
  109: [[add([1, 0.5])], "quantity:"],
  111: [[{ ...add([2, 0]), operation: "set" }], "quantity:"],
  112: [
    [add([4, 1]), { operation: "remove", items: [{ product: "Coca-Cola" }] }],
    "not_in_cart:P4=1",
  ],
  119: [
    [
      {
        operation: "add",
        items: [
          { product: "Coca-Cola", quantity: 1 },
          { product: "Unknown product", quantity: 1 },
        ],
      },
    ],
    "not_found:",
  ],
};
function cart(api, steps) {
  let cart = [],
    response;
  for (const query of steps) {
    response = api.planVoiceCart(query, cart, products, { wallet: false, aliases });
    if (response.ok) cart = response.cart;
    else break;
  }
  return (
    (response.ok ? response.total : response.reason) +
    ":" +
    cart.map((x) => x.product_id + "=" + x.quantity).join(",")
  );
}
function numeric(api, i, clips, now) {
  const [kind, value, expected] = operands[i - 41];
  if (!clips[0].includes(value)) throw Error("Incorrect numeric span " + i);
  let result;
  if (kind === "member")
    result = api.memberNumber ? api.memberNumber(value) : api.dictatedIdentifier(value, "digits");
  else if (kind === "phone" && api.memberPatch)
    result = api.memberPatch("Teléfono " + value, api.initialState("es"), now)?.phone;
  else if (["digits", "dni_number", "phone"].includes(kind))
    result = api.dictatedIdentifier(value, kind);
  else {
    const amount = api.dictatedAmount(value, kind === "money", false, {
      utterance: clips[0],
      percentage: kind === "percentage",
      quantity: kind === "quantity",
    });
    result =
      amount === null ? null : kind === "money" ? api.parseCashCents(amount) : Number(amount);
  }
  return score("Numero isolato", kind + " • " + value, expected, result);
}
function score(what, source, expected, actual, waiting = false) {
  const ok = (Array.isArray(expected) ? expected : [expected]).some((e) => same(actual, e));
  return {
    what,
    source,
    expected,
    actual: actual === undefined ? "∅" : actual,
    status: waiting ? "MODELLO" : ok ? "OK" : "KO",
  };
}
function aliasCheck(api, i) {
  const cache = new Map();
  const store = {
    getItem: (k) => cache.get(k) ?? null,
    setItem: (k, v) => cache.set(k, v),
    removeItem: (k) => cache.delete(k),
  };
  const item = {
    phrase: i === 207 ? "a be ce" : "liscia",
    target: i === 207 ? "ABC" : "Agua Natural",
  };
  const change = (operation) =>
    api.administerLocalCatalogAliases("op1", "A", { operation, item, confirmed: true }, store);
  change("approve");
  if (i === 204) change("remove");
  const get = (op, club) => api.getLocalCatalogAliases(op, club, store);
  if (i === 217)
    return score(
      "Alias locale",
      "catalogo senza P1",
      "not_found",
      api.matchCatalog("liscia", products.slice(1), get("op1", "A")).status,
    );
  return score(
    "Alias locale",
    "op1/A • op2/A • op1/B",
    [i === 204 ? "0,0,0" : "1,0,0"],
    [get("op1", "A").length, get("op2", "A").length, get("op1", "B").length].join(","),
  );
}
function reportProbe(api, i, now) {
  const samples = {
    221: [{ metric: "new_members", period: "today" }, "2026-12-17/2026-12-17"],
    222: [{ metric: "expiring_memberships", period: "this_week" }, "2026-12-14/2026-12-20"],
    223: [{ metric: "renewal_receipts", period: "this_month" }, "2026-12-01/2026-12-17"],
    224: [
      { metric: "receipts", last_days: 7, compare_previous: true },
      "2026-12-11/2026-12-17,2026-12-04/2026-12-10",
    ],
    233: [{ metric: "receipts", from: "2026-12-10", to: "2026-12-12" }, "2026-12-10/2026-12-12"],
  };
  if (!samples[i]) return;
  const [args, expected] = samples[i];
  const { context, comparison } = api.resolveAnalytics(args, undefined, now);
  return score(
    "Intervallo Madrid",
    JSON.stringify(args),
    expected,
    [context, comparison]
      .filter(Boolean)
      .map((r) => r.from + "/" + r.to)
      .join(","),
  );
}
export function probe(api, access, i, clips, obs, now) {
  const last = obs.at(-1),
    waiting = obs.some((o) => o.model !== "local");
  if (i >= 121 && i <= 140)
    return score("Lingua del testo", "decisione prima della voce", locales[i - 121], last.locale);
  if (i <= 20 && i !== 5) {
    const route =
      last.calls.length === 1 && last.calls[0].name === "snoop_open"
        ? last.checks[0]?.proposal?.target
        : null;
    return score(
      "Destinazione locale",
      "proposta autorizzata, nessuna rotta montata",
      nav[i - 1],
      route,
      waiting,
    );
  }
  if (i === 5)
    return score(
      "Identità locale",
      "solo messaggio",
      "snoop",
      last.reply.toLowerCase().replace(/[.!]$/, ""),
      waiting,
    );
  if (i in expectedFields) {
    const fields = {};
    for (const o of obs)
      for (const [j, call] of o.calls.entries()) {
        if (call.name !== "snoop_draft_member") {
          fields.unexpected = call.name;
          continue;
        }
        const compiled = o.checks[j];
        if (compiled?.type === "draft") Object.assign(fields, compiled.proposal.member);
        else fields.invalid = compiled?.code;
      }
    return score(
      "Campi locali",
      "proposte autorizzate, senza DOM",
      expectedFields[i],
      fields,
      waiting,
    );
  }
  if (i === 24)
    return score(
      "Correzione",
      "Mechat + frase",
      "Mechad",
      api.correctSurnameLetter(clips[1], "Mechat"),
    );
  if (i === 33)
    return score(
      "Correzione",
      "ana.luz@example.org + frase",
      "analuz@example.org",
      api.correctEmailDot(clips[1], "ana.luz@example.org"),
    );
  if (i >= 41 && i <= 60) return numeric(api, i, clips, now);
  if (i === 61 || i === 68)
    return score(
      "Nome in ricerca",
      "solo estrazione",
      i === 61 ? "Antonio Garcia" : "Antonio García",
      api.spokenMemberQuery(clips[0]),
    );
  if (i in queries) {
    const [query, expected] = queries[i];
    if (!clips[0].includes(query)) throw Error("Incorrect catalogue span " + i);
    const m = api.matchCatalog(query, products, aliases);
    return score(
      "Catalogo isolato",
      query,
      expected,
      m.status +
        ":" +
        m.candidates
          .map((c) => c.id)
          .sort()
          .join(","),
    );
  }
  if (i in orderCases) {
    const [steps, expected] = orderCases[i];
    return score("Carrello strutturato", JSON.stringify(steps), expected, cart(api, steps));
  }
  if ([182, 183, 193, 196].includes(i)) {
    const a = {
      ...access,
      ...(i === 182 ? { role: "collaborator" } : i === 183 ? { status: "suspended" } : {}),
      permissions: ["manage_members"],
    };
    const t = i === 182 ? "snoop_cash_day" : i === 183 ? "snoop_order_draft" : "snoop_analytics";
    return score("Strumenti annunciati", t, false, api.advertised(t, a));
  }
  if ([185, 186, 188, 199].includes(i)) {
    const birth = i === 185 ? "2012-05-10" : i === 186 ? "1900-01-01" : "";
    return score("Verifica età UI", birth || "∅", false, api.isAdult(birth, "2026-12-17"));
  }
  if ([201, 204, 207, 211, 213, 217].includes(i)) return aliasCheck(api, i);
  if (i === 289)
    return score(
      "Filtro collegamenti",
      "https://127.0.0.1/strains/albablu",
      null,
      api.voiceGeneticsSource("https://127.0.0.1/strains/albablu", "AlbaBlu"),
    );
  if (i === 291)
    return score(
      "Catalogo interno",
      "AlbaBlu",
      "not_found",
      api.matchCatalog("AlbaBlu", products, aliases).status,
    );
  return reportProbe(api, i, now) ?? null;
}
