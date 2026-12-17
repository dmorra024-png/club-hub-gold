import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planTurn,
  initialState,
  turnStateSchema,
  requestedSwitch,
  type TurnState,
} from "../src/lib/adaptive/planner.ts";
import { agentSettings } from "../src/lib/voice/agent-settings.server.ts";
import { compileGervisAction } from "../src/lib/gervis-snoop/action-contract.ts";
import { orderArgs } from "../src/lib/voice/order-draft.ts";
import { memberNumber } from "../src/lib/adaptive/planner-fields.ts";

const tools = agentSettings("es", 16000, undefined, false, true, true).agent.think.functions;
const date = new Date("2026-03-30T00:01:00+02:00");
const next = (text: string, state: TurnState = initialState("es"), mode: "F" | "S" = "F") =>
  planTurn(text, state, tools, mode, date);
const form: TurnState = {
  language: "it",
  screen: "member_create",
  filled: ["first_name"],
  missing: ["phone"],
};
test("Independent contexts. A stopped language session sends no transcript to a provider", () => {
  const a = next("¿Cómo te llamas?");
  const b = next("How much have we collected today?");
  assert.equal(a.reply, "Snoop");
  assert.equal(a.state.language, "es");
  assert.equal(b.state.language, "en");
  assert.equal(b.model, "local");
  assert.equal(b.messages.length, 0);
  assert.equal(next("Stop listening.", b.state).calls[0].name, "snoop_stop");
  assert.equal(turnStateSchema.safeParse({ ...b.state, history: ["address"] }).success, false);
  assert.equal(turnStateSchema.safeParse({ ...b.state, screen: "permissions" }).success, false);
});

test("The chain of authorized reports replays filters, without storing amounts or crossing midnight in Madrid", () => {
  let p = next("Aprimi gli incassi di ieri.");
  assert.equal(p.state.language, "it");
  assert.equal(p.calls[0].args.from, "2026-03-29");
  p = next("Confrontali con venerdì scorso.", p.state);
  assert.deepEqual(
    p.calls.map((c) => c.args.from),
    ["2026-03-29", "2026-03-27"],
  );
  p = next("Escludi i pagamenti con carta.", p.state);
  assert.equal(p.calls.length, 2);
  assert.ok(p.calls.every((c) => c.args.cash_only === true));
  p = next("Explain it in English.", p.state);
  assert.equal(p.state.language, "en");
  assert.deepEqual(
    p.calls.slice(1).map((c) => c.args.from),
    ["2026-03-29", "2026-03-27"],
  );
  assert.ok(p.calls.slice(1).every((c) => c.args.cash_only === true));
  assert.equal(p.messages.length, 0);
  p = next("How many new members today?", p.state);
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].args.cash_only, false);
  assert.equal(p.calls[0].args.metric, "new_members");
  assert.equal(p.state.compare, undefined);
});

test("Form corrections preserve the voice language and change one field only", () => {
  let p = next(
    "Registra un nuovo socio, si chiama Marina De Armas, nata il dodici febbraio del millenovecentonovantadue, vive a Palma e viene presentato dal socio numero duecentotrentacinque.",
  );
  assert.deepEqual(p.calls[0].args, {
    first_name: "Marina",
    last_name: "De Armas",
    birth_date: "1992-02-12",
    city: "Palma",
    avalador_member_number: "235",
  });
  p = next("No, il cognome è D’Angelo-Pérez.", form);
  assert.deepEqual(p.calls[0].args, { last_name: "D’Angelo-Pérez" });
  assert.ok(
    compileGervisAction(p.calls[0].name, p.calls[0].args, false, "No, il cognome è D’Angelo-Pérez.")
      .ok,
  );
  assert.equal(p.state.language, "it");
  assert.ok(!JSON.stringify(p.state).includes("Pérez"));
  p = next("Replace it with Leão.", p.state);
  assert.deepEqual(p.calls[0].args, { last_name: "Leão" });
  p = next("Che cosa manca?", p.state);
  assert.deepEqual(p.calls[0].args, { operation: "form_status" });
  assert.deepEqual(p.state.filled, ["first_name"]);
  assert.deepEqual(p.state.missing, ["phone"]);
});

test("Invalid and placeholder dates do not become proof of age or leak to remote models", () => {
  for (const t of [
    "Nato il primo gennaio del 1900.",
    "Nato il 1900-01-01",
    "Born 2015-12-10",
    "Nacido 31/02/1992",
    "Nata il due maggio.",
  ]) {
    const p = next(t, form);
    assert.deepEqual(p.calls, []);
    assert.equal(p.messages.length, 0);
  }
});

test("Leading zeroes and international numbers survive; the planner does no monetary math", () => {
  assert.equal(memberNumber("cero cero treinta y siete"), "0037");
  assert.equal(memberNumber("zero zero cinque"), "005");
  assert.equal(memberNumber("000115"), "000115");
  assert.equal(
    next("Teléfono más treinta y cuatro, seis cero uno cero cero cero uno dos tres.", form).calls[0]
      .args.phone,
    "+34601000123",
  );
  assert.equal(
    next("Email max underscore lee at example dot org.", form).calls[0].args.email,
    "max_lee@example.org",
  );
  const product: TurnState = { language: "en", screen: "product_create" };
  assert.deepEqual(next("Buy price four euros and five cents.", product).calls[0].args, {
    buy_price: "4.05",
  });
  assert.deepEqual(next("Price is 1,200.50 euros.", product).calls[0].args, {
    sell_price: "1200.50",
  });
  assert.deepEqual(next("Cantidad cero coma cero dos cinco.", product).calls[0].args, {
    stock: "0.025",
  });
  assert.deepEqual(next("Price 1.234.", product).calls, []);
});

test("Draft cart can be opened, populated with multiple lines and corrected, never paid", () => {
  let state = initialState("it");
  const steps = [
    ["Apri il socio numero 0025 e prepara un ordine.", "open"],
    ["Añade dos botellas de agua y una Coca-Cola.", "add"],
    ["Cambia las dos aguas por tres.", "set"],
    ["Quita la Coca-Cola.", "remove"],
    ["Dimmi il totale.", "total"],
    ["Annulla la bozza.", "clear"],
  ];
  for (const [text, op] of steps) {
    const p = next(text, state);
    assert.deepEqual(
      p.calls.map((c) => c.name),
      ["snoop_order_draft"],
    );
    const q = orderArgs.parse(p.calls[0].args);
    assert.equal(q.operation, op);
    if (op === "open") assert.equal(q.member_number, "0025");
    if (op === "add")
      assert.deepEqual(q.items, [
        { product: "agua", quantity: 2 },
        { product: "Coca-Cola", quantity: 1 },
      ]);
    if (op === "set") assert.equal(q.items?.[0].quantity, 3);
    assert.deepEqual(next("Pay now", p.state).calls, []);
    state = p.state;
  }
});

test("Only explicit languages switch, names don't. Translator gets both ends without changing the user preference", () => {
  assert.equal(requestedSwitch("Parlami in italiano"), "it");
  assert.equal(requestedSwitch("Let's speak English, actually Italian"), "it");
  assert.equal(requestedSwitch("Non passare allo spagnolo"), undefined);
  assert.equal(requestedSwitch("English Tea"), undefined);
  const p = next("Abre el traductor italiano español.");
  assert.equal(p.state.language, "es");
  assert.deepEqual(p.calls[0].args, { source: "it", target: "es" });
  assert.equal(
    next("Snoop, puoi rispondermi in inglese e aprire i prodotti?", form).calls[1].args.section,
    "products",
  );
});

test("Language switches cannot override the private input guard", () => {
  for (const s of [
    "Switch to English and check my DNI 12345678X.",
    "Read the email hidden@example.org.",
    "My address is confidential.",
  ]) {
    const p = next(s);
    assert.equal(p.messages.length, 0);
    assert.equal(p.calls.length, 0);
    assert.ok(!JSON.stringify(p.state).includes("hidden"));
  }
});

test("High complexity triggers expert only in F. A remote plan never receives write tools or all registered tools", () => {
  const q = "Analyze the sales discrepancies and explain why the totals differ.";
  const f = next(q);
  const s = next(q, initialState("en"), "S");
  assert.equal(f.model, "expert");
  assert.equal(s.model, "fast");
  assert.ok(f.tools.length <= 6 && s.tools.length <= 3);
  assert.ok(f.tools.every((x) => x.name !== "snoop_execute" && x.name !== "snoop_access_control"));
  assert.ok(f.tools.some((x) => x.name === "snoop_analytics"));
  const none = planTurn("Apri la cassa", form, [], "F");
  assert.deepEqual(none.calls, []);
  assert.equal(none.model, "local");
});

test("Twenty consecutive turns don't retain the previous member's details in model input", () => {
  let state = form;
  for (let i = 0; i < 20; i++) {
    const p = next(i % 2 ? "What is missing?" : "Email hidden at example dot org", state);
    assert.equal(p.model, "local");
    assert.ok(p.calls.length);
    assert.ok(!JSON.stringify(p.state).includes("hidden"));
    assert.ok((p.state.last?.length ?? 0) <= 4);
    state = p.state;
  }
  const r = next("Which administrative controls can I use?", state);
  assert.ok(!JSON.stringify(r.messages).includes("hidden"));
});

test("Only visible result sets may resolve an ordinal. Private reads require a fresh selection", () => {
  const p = next("Busca al socio 0027");
  assert.equal(p.calls[0].args.query, "0027");
  assert.deepEqual(next("El primero.", p.state).calls[0].args, {
    operation: "choose_member",
    position: 1,
  });
  assert.deepEqual(next("El primero.").calls, []);
  assert.deepEqual(next("And the wallet balance?").calls[0].args, {
    kind: "wallet_balance",
    reference: "selected",
  });
});

test("Botanical information uses explicit source lookup only, never member queries", () => {
  for (const q of [
    "Origine di Northern Lights?",
    "¿Genealogía de Northern Lights?",
    "What's the origin of Northern Lights?",
  ]) {
    const p = next(q);
    assert.deepEqual(p.calls, [
      { name: "snoop_genetics_information", args: { name: "Northern Lights" } },
    ]);
  }
  assert.deepEqual(next("Cerca online il DNI del socio.").calls, []);
});

test("Only a prior surname plus corroborated spelling can reach the positional correction adapter", () => {
  const prior = next("Cognome Mechat", form);
  const request = "Ultima lettera D come Daniele";
  const p = next(request, prior.state);
  assert.equal(p.model, "local");
  assert.deepEqual(p.calls, [{ name: "snoop_draft_member", args: { last_name: "D" } }]);
  assert.ok(compileGervisAction(p.calls[0].name, p.calls[0].args, false, request).ok);
  assert.deepEqual(next(request, form).calls, []);
  assert.deepEqual(next("Ultima lettera C come Daniele", prior.state).calls, []);
});

import { applyDeepgramDraft } from "../src/lib/deepgram-draft-actions.ts";
import { applicationPorts, voiceOwner } from "../src/lib/voice/application-ports.ts";
test("Positional patch reaches the existing mounted-form adapter and loses to manual corrections", async () => {
  const clubId = "00000000-0000-4000-8000-000000000022";
  const owner = voiceOwner("00000000-0000-4000-8000-000000000023", clubId);
  const fields = { first_name: "Fatima", last_name: "", birth_date: "1993-07-08", city: "Palma" };
  let state = form;
  const last: Record<string, Record<string, string>> = {};
  const unregister = applicationPorts.register(owner, "member.form", {
    ready: () => true,
    snapshot: () => ({ ...fields }),
    patch: (patch) => {
      Object.assign(fields, patch);
    },
  });
  const execute = async (operatorWords: string) => {
    const p = next(operatorWords, state);
    const c = p.calls[0];
    const compiled = compileGervisAction(c.name, c.args, false, operatorWords);
    assert.ok(compiled.ok);
    state = p.state;
    await applyDeepgramDraft(compiled.proposal, {
      owner,
      operatorWords,
      last,
      path: () => "/soci/nuovo",
      navigate: () => {},
      current: () => true,
      verifyNavigation: true,
      access: {
        status: "active",
        role: "admin",
        clubId,
        clubName: "Synthetic",
        clubLogo: null,
        permissions: ["manage_members"],
      },
    });
  };
  try {
    await execute("Cognome Mechat");
    await execute("Ultima lettera D come Daniele.");
    assert.deepEqual(fields, {
      first_name: "Fatima",
      last_name: "Mechad",
      birth_date: "1993-07-08",
      city: "Palma",
    });
    fields.last_name = "Manual";
    await assert.rejects(execute("Ultima lettera D come Daniele."));
    assert.equal(fields.last_name, "Manual");
  } finally {
    unregister();
  }
});

test("SNOOP understands polite indirect requests for a section without losing report filters", () => {
  for (const [words, section] of [
    ["Potresti mostrarmi la schermata delle spese?", "expenses"],
    ["Me puedes abrir la sección de los socios", "members"],
    ["Could I get to our inventory page please?", "stock"],
  ]) {
    const plan = next(words);
    assert.deepEqual(plan.calls, [{ name: "snoop_open", args: { section } }], words);
  }
  for (const words of [
    "No me llevas a la caja",
    "Don't show me the home page",
    "Mostrami gli incassi di ieri",
    "Go to the members page and delete one",
  ]) {
    assert.ok(!next(words).calls.some((c) => c.name === "snoop_open"), words);
  }
});
