import test from "node:test";
import assert from "node:assert/strict";
import { compileGervisAction } from "../src/lib/gervis-snoop/action-contract.ts";
import { ExecutionRequest } from "../src/lib/voice/execution-registry.ts";
import { spokenMemberQuery } from "../src/lib/voice/member-query.ts";
import { agentSettings } from "../src/lib/voice/agent-settings.server.ts";

function draft(action: string, fields: Record<string, string>) {
  const result = compileGervisAction(action, fields);
  assert(result.ok, JSON.stringify(result));
  return result.proposal;
}

test("A missing, invalid, placeholder or underage date cannot authorize a member action", () => {
  const create = {
    first_name: "Ana",
    last_name: "Prueba",
    phone: "",
    email: "",
    city: "Palma",
    postal_code: "",
    address: "",
    plan_id: null,
    method: "cash",
  };
  const edit = { id: "00000000-0000-4000-8000-000000000001" };
  for (const [action, args] of [
    ["member.create", create],
    ["member.update", edit],
  ] as const) {
    for (const birth_date of ["", null, "2024-02-31", "2024-04-04", "1900-01-01"]) {
      assert(!ExecutionRequest.safeParse({ action, arguments: { ...args, birth_date } }).success);
    }
    assert(
      ExecutionRequest.safeParse({ action, arguments: { ...args, birth_date: "1995-03-12" } })
        .success,
    );
  }
  assert(!ExecutionRequest.safeParse({ action: "member.create", arguments: create }).success);
  assert(
    !ExecutionRequest.safeParse({
      action: "member_field.set",
      arguments: { field_key: "birth_date", required: false, visible: false },
    }).success,
  );
  assert(!compileGervisAction("snoop_draft_member", { birth_date: "1/1/1900" }).ok);
  assert(!compileGervisAction("snoop_edit_member", { birth_date: "2024-03-15" }).ok);
});

test("IT/ES/EN monetary and quantity slots preserve cents and reject ambiguous amounts", () => {
  for (const [spoken, expected] of [
    ["quattro euro e cinque centesimi", "4.05"],
    ["cuatro euros con cinco céntimos", "4.05"],
    ["four euros and five cents", "4.05"],
    ["four point five", "4.5"],
    ["seventy-five point zero five", "75.05"],
    ["one hundred and twenty euros and ten cents", "120.10"],
    ["cinque virgola zero cinque", "5.05"],
    ["dos coma cincuenta", "2.50"],
  ])
    assert.equal(
      draft("snoop_draft_cash", { opening_cash: spoken }).cash?.opening_cash,
      expected,
      spoken,
    );
  for (const spoken of [
    "one or two",
    "one point zero zero five",
    "4.123",
    "10 euros and 125 cents",
    "quattro cinque",
    "e",
    "dos tres",
    "1.000,00",
  ]) {
    assert(!compileGervisAction("snoop_draft_cash", { closing_cash: spoken }).ok, spoken);
  }
  const product = draft("snoop_draft_product", {
    stock: "three point five",
    destination: "warehouse",
    buy_price: "2,05 €",
  });
  assert.deepEqual(product.product, { stock: "3.5", destination: "almacen", buy_price: "2.05" });
  assert.equal(
    draft("snoop_draft_stock", { name: "Item", delta: "menos dos coma cincuenta" }).stock_movement
      ?.delta,
    "-2.50",
  );
});

test("Identity and contact dictation preserves explicit punctuation, accents and leading zeroes", () => {
  for (const email of [
    "ana punto rossi chiocciola example punto test",
    "ana punto rossi arroba example punto test",
    "ana dot rossi at example dot test",
  ]) {
    const member = draft("snoop_draft_member", {
      email,
      first_name: "Ana María",
      last_name: "De Luca",
      phone: "plus three four zero zero zero zero zero zero",
      dni_number: "zero uno due tre quattro cinque sei sette L",
    }).member;
    assert.equal(member.first_name, "Ana María");
    assert.equal(member.last_name, "De Luca");
    assert.equal(member.dni_number, "01234567L");
    assert.equal(member.email, "ana.rossi@example.test");
    assert.equal(member.phone, "+34000000");
  }
  for (const [fields, text] of [
    [{ email: "ana@example.test" }, "ana@example.test or maria@example.test"],
    [{ dni_number: "01234567L" }, "DNI 12345678Z"],
  ] as const) {
    const result = compileGervisAction("snoop_draft_member", fields, false, text);
    assert(!result.ok);
    assert(!JSON.stringify(result).includes("12345678Z"));
  }
});

test("Search synonyms preserve names. The response voice and language follow selection, independent of input hints", () => {
  for (const query of [
    "Please look up the member named Fátima De Luca",
    "Could you find Fátima De Luca?",
    "Cerca la socia Fátima De Luca",
    "Busca a la socia Fátima De Luca",
  ]) {
    assert.equal(spokenMemberQuery(query), "Fátima De Luca");
  }
  for (const [language, reply] of [
    ["it", "Italian"],
    ["es", "Spanish"],
    ["en", "English"],
  ] as const) {
    const settings = agentSettings(language, 48000, undefined, false, false, true);
    assert.equal(settings.agent.listen.provider.language_hints[0], language);
    assert(settings.agent.speak.provider.model.endsWith("-" + language));
    assert(settings.agent.think.prompt.includes("Speak only " + reply));
  }
});
