import assert from "node:assert/strict";
import { test } from "node:test";
import { compileGervisAction } from "../src/lib/gervis-snoop/action-contract.ts";
import { parseCashCents } from "../src/lib/member-administration.ts";
import { correctSurnameLetter } from "../src/lib/gervis-snoop/surname-correction.ts";
import { correctEmailDot } from "../src/lib/gervis-snoop/email-correction.ts";
import { validStockQuantity } from "../src/lib/stock-quantity.ts";
import { protectedVoicePatch } from "../src/lib/deepgram-draft-actions.ts";

function draft(action: string, fields: Record<string, string>, transcript: string) {
  const result = compileGervisAction("snoop_draft_" + action, fields, false, transcript);
  assert(result.ok, JSON.stringify(result));
  return result.proposal;
}

// These are field utterances (the preceding question identified the field).
// Test the production semantic compiler and exact integer-cent form boundary.
const money = [
  ["milleduecento", 120000],
  ["dodicimila", 1200000],
  ["milleduecentocinquanta", 125000],
  ["2 virgola cinque", 250],
  ["zero virgola settantacinque", 75],
  ["quattro euro e cinque centesimi", 405],
  ["duecento euro", 20000],
  ["undicimilaottocentotrentatré euro", 1183300],
  ["ventotto centesimi", 28],
  ["quattro virgola zero uno", 401],
  ["mil doscientos euros", 120000],
  ["doce mil", 1200000],
  ["mil doscientos cincuenta euros", 125000],
  ["dos coma cinco", 250],
  ["cero coma setenta y cinco", 75],
  ["cuatro euros con cinco céntimos", 405],
  ["doscientos euros", 20000],
  ["treinta y dos euros y ocho céntimos", 3208],
  ["veintidós céntimos", 22],
  ["ciento ochenta y uno coma cero siete", 18107],
  ["one thousand two hundred euros", 120000],
  ["twelve thousand", 1200000],
  ["one thousand two hundred and fifty euros", 125000],
  ["two point five", 250],
  ["zero point seventy-five", 75],
  ["four euros and five cents", 405],
  ["two hundred euros", 20000],
  ["ninety-nine cents", 99],
  ["one euro and one cent", 101],
  ["twenty-one thousand and eight", 2100800],
  ["1.200,50", 120050],
  ["1,200.50", 120050],
  ["1200.50", 120050],
  ["€0,07", 7],
  ["7.900,05 euro", 790005],
  ["0.29 EUR", 29],
] as const;
for (const [input, cents] of money) {
  test("money · " + input, () => {
    const cash = draft("cash", { opening_cash: input }, input).cash!;
    assert.equal(parseCashCents(cash.opening_cash!), cents);
    const replay = draft("cash", cash, input);
    assert.deepEqual(replay.cash, cash);
  });
}

const percentages = [
  ["dodici e mezzo per cento", "12.5"],
  ["doce y medio por ciento", "12.5"],
  ["twelve and a half percent", "12.5"],
  ["dieci virgola zero cinque per cento", "10.05"],
  ["veinte coma cinco por ciento", "20.5"],
  ["twenty-five point zero one per cent", "25.01"],
  ["0,75%", "0.75"],
] as const;
for (const [input, value] of percentages) {
  test("percentage · " + input, () => {
    assert.equal(draft("discount", { percentage: input }, input).form?.fields.percentage, value);
  });
}

const quantities = [
  ["zero virgola zero zero cinque grammi", "0.005"],
  ["uno virgola due tre quattro grammi", "1.234"],
  ["due virgola centoventicinque", "2.125"],
  ["cero coma cero dos cinco gramos", "0.025"],
  ["dos coma ciento veinticinco gramos", "2.125"],
  ["one point two five zero grams", "1.250"],
  ["two point one two five", "2.125"],
  ["3,125 g", "3.125"],
  ["1.125 grams", "1.125"],
  ["meno due virgola zero zero sette grammi", "-2.007"],
  ["más tres coma dos cinco cero gramos", "+3.250"],
  ["minus five point zero zero one grams", "-5.001"],
] as const;
for (const [input, value] of quantities) {
  test("quantity · " + input, () => {
    const actual = /^[+-]/.test(value)
      ? draft("stock", { name: "Sample", delta: input }, input).stock_movement?.delta
      : draft("product", { stock: input }, input).product.stock;
    assert.equal(actual, value);
    assert(validStockQuantity(Math.abs(Number(actual)), "gr"));
    assert(!validStockQuantity(Math.abs(Number(actual)), "unit"));
  });
}

const identifiers = [
  ["phone", "più tre nove zero zero uno due tre quattro", "+39001234"],
  ["phone", "más tres cuatro cero uno dos tres cuatro cinco", "+34012345"],
  ["phone", "plus four four zero zero six seven eight nine", "+44006789"],
  ["phone", "+39 zero uno due 003", "+39012003"],
  ["phone", "00 34 600 100 200", "0034600100200"],
  ["dni_number", "zero zero uno due tre quattro cinque sei D come Daniele", "00123456D"],
  ["dni_number", "X cero uno dos tres cuatro cinco seis Z de Zaragoza", "X0123456Z"],
  ["dni_number", "zero one two three four five six seven L as in London", "01234567L"],
  ["dni_number", "Y-001-2345-m", "Y0012345M"],
  ["email", "mario punto rossi chiocciola example punto test", "mario.rossi@example.test"],
  ["email", "rosa guión bajo paz arroba example punto test", "rosa_paz@example.test"],
  ["email", "anna hyphen jane plus one at example dot test", "anna-jane+one@example.test"],
  ["email", "giulia trattino basso blu chiocciola example punto test", "giulia_blu@example.test"],
  ["avalador_member_number", "zero zero zero uno due tre", "000123"],
  ["avalador_member_number", "cero cero cuatro dos", "0042"],
  ["postal_code", "zero zero six two five", "00625"],
  ["first_name", "María José", "María José"],
  ["last_name", "D'Angelo", "D'Angelo"],
  ["last_name", "O’Neill-Smith", "O’Neill-Smith"],
  ["last_name", "García de la Peña", "García de la Peña"],
] as const;
for (const [field, input, value] of identifiers) {
  test("identifier · " + input, () => {
    assert.equal(draft("member", { [field]: input }, input).member[field], value);
  });
}

const corrections = [
  ["ultima lettera D come Daniele", "Mechat", "Mechad"],
  ["la última letra es D de David", "Mechat", "Mechad"],
  ["change the last letter to D as in David", "Mechat", "Mechad"],
  ["sostituisci la T con la D", "D’Art", "D’Ard"],
  ["leva il punto tra Mario e Rossi", "mario.rossi@example.test", "mariorossi@example.test"],
  ["quita el punto entre Ana y Paz", "ana.paz.2@example.test", "anapaz.2@example.test"],
  ["remove the dot between Ann and Lee", "a.ann.lee@example.test", "a.annlee@example.test"],
] as const;
for (const [input, current, expected] of corrections) {
  test("correction · " + input, () => {
    const field = current.includes("@") ? "email" : "last_name";
    const value = (field === "email" ? correctEmailDot : correctSurnameLetter)(input, current);
    assert.equal(value, expected);
    const patch = { [field]: value };
    const last = { [field]: current };
    assert.deepEqual(protectedVoicePatch(last, last, patch).applied, patch);
    assert.deepEqual(protectedVoicePatch({ [field]: "Manual" }, last, patch), {
      applied: {},
      skipped: [field],
    });
  });
}

test("no guessing on malformed amounts, units, excess precision or alternatives", () => {
  for (const input of [
    "1,200",
    "1.200",
    "1,23.45",
    "-4.50",
    "due o tre euro",
    "dos tres",
    "20.009",
    "1e3",
    "1,23,4",
    "fifty and twenty",
    "cento cento",
    "zero mille",
    "€ 1 EUR",
    "10 euros and 125 cents",
  ]) {
    assert(
      !compileGervisAction("snoop_draft_cash", { opening_cash: input }, false, input).ok,
      input,
    );
  }
  for (const input of [
    "1.234",
    "3,145",
    "1.2345 g",
    "2kg",
    "dos o tres",
    "zero point zero zero one two",
  ]) {
    assert(!compileGervisAction("snoop_draft_product", { stock: input }, false, input).ok, input);
  }
  for (const input of ["one hundred and one percent", "zero per cento", "1.001%"]) {
    assert(
      !compileGervisAction("snoop_draft_discount", { percentage: input }, false, input).ok,
      input,
    );
  }
});

test("incomplete or conflicting cues never change spelling, domain or unrelated punctuation", () => {
  assert.equal(correctSurnameLetter("ultima lettera D come Marco", "Mechat"), null);
  assert.equal(correctSurnameLetter("cambia la T con la D", "Tart"), null);
  assert.equal(correctSurnameLetter("Mechat, ultima lettera S", "Marat"), null);
  assert.equal(correctSurnameLetter("ultima lettera D o T", "Mechat"), null);
  assert.equal(correctEmailDot("leva il punto tra Mario e Rossi", "ana.paz@example.test"), null);
  assert.equal(
    correctEmailDot("leva il punto tra Mario e Rossi", "mario.rossi.mario.rossi@example.test"),
    null,
  );
  assert.equal(
    correctEmailDot("remove the dot between example and test", "ana.paz@example.test"),
    null,
  );
});

test("the model cannot silently rescale, round or choose a conflicting field value", () => {
  for (const [action, fields, utterance] of [
    ["cash", { opening_cash: "12000" }, "milleduecento"],
    ["cash", { opening_cash: "1200" }, "dodicimila"],
    ["cash", { closing_cash: "75" }, "zero virgola settantacinque"],
    ["cash", { opening_cash: "120050" }, "1.200,50"],
    ["cash", { opening_cash: "1.2" }, "1,200.50"],
    ["cash", { closing_cash: "1200" }, "1,200"],
    ["product", { buy_price: "4.50" }, "quattro euro e cinque centesimi"],
    ["product", { sell_price: "15" }, "quince o dieciséis euros"],
    ["product", { stock: "2.12" }, "two point one two five grams"],
    ["stock", { name: "Sample", delta: "+2.5" }, "meno due virgola cinque"],
    ["discount", { percentage: "12" }, "doce y medio por ciento"],
    ["member", { phone: "390123456" }, "telefono più tre nove zero uno due tre quattro cinque sei"],
    ["member", { phone: "+340123456" }, "+340123456 or +340123457"],
    ["member", { dni_number: "01234567M" }, "DNI cero uno dos tres cuatro cinco seis siete L"],
    ["member", { email: "mario.rossi@example.test" }, "mariorossi chiocciola example punto test"],
  ] as const) {
    const result = compileGervisAction("snoop_draft_" + action, fields, false, utterance);
    assert(!result.ok, utterance);
    assert(!JSON.stringify(result).includes(utterance));
  }
});

test("the spoken compound De Santis request compiles into separate sponsor and applicant fields", () => {
  const text =
    "Registra un nuovo socio, si chiama Alessandro De Santis, nato il dodici febbraio del millenovecentonovantadue, vive a Palma e viene presentato dal socio numero duecentotrentacinque.";
  const fields = {
    first_name: "Alessandro",
    last_name: "De Santis",
    birth_date: "il dodici febbraio del millenovecentonovantadue",
    city: "Palma",
    avalador_member_number: "duecentotrentacinque",
  };
  const result = draft("member", fields, text);
  assert.deepEqual(result.member, {
    ...fields,
    birth_date: "1992-02-12",
    avalador_member_number: "235",
  });
  assert.equal(
    draft("member", { avalador_member_number: "zero zero due" }, "numero zero zero due").member
      .avalador_member_number,
    "002",
  );
});
for (const [date, expected] of [
  ["il 14 maggio del 1990", "1990-05-14"],
  ["doce de febrero de mil novecientos noventa y dos", "1992-02-12"],
  ["February twelfth nineteen ninety two", "1992-02-12"],
  ["the twenty-ninth of February two thousand", "2000-02-29"],
  ["December 31st, 1982", "1982-12-31"],
  ["May 4th 1982", "1982-05-04"],
  ["January first nineteen oh six", "1906-01-01"],
] as const)
  test("spoken date · " + date, () => {
    assert.equal(draft("member", { birth_date: date }, date).member.birth_date, expected);
  });
test("missing years, impossible days, minors, sentinel and ambiguous dates cannot be staged", () => {
  for (const date of [
    "January 3rd",
    "June first 96",
    "February 30th 1992",
    "April 22th 1981",
    "primo gennaio del millenovecento",
    "12 de febrero de 2023",
    "12 May 1975 or 1988",
  ]) {
    const result = compileGervisAction("snoop_draft_member", { birth_date: date }, false, date);
    assert(!result.ok, date);
  }
});
