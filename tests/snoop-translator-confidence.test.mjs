import { test } from "node:test";
import assert from "node:assert/strict";
import { acousticLanguage, corroborated } from "../public/translator-language.js";
const ranked = (o) => Object.entries(o).map(([lang, score]) => ({ lang, score }));
test("A clear language within the local pair works directly, an excluded language is never forced", () => {
  const scores = ranked({ en: 10, es: 6, it: 4 });
  assert.deepEqual(acousticLanguage(scores, "es", "en"), { source: "en", review: false });
  assert.throws(() => acousticLanguage(scores, "es", "it"), /LANGUAGE_UNCERTAIN/);
});
test("Close acoustic scores remain uncertain", () => {
  assert.throws(
    () => acousticLanguage(ranked({ en: 10, it: 9.9, es: 9.8 }), "es", "it"),
    /LANGUAGE_UNCERTAIN/,
  );
});
test("Pair-local evidence is review only. Preserve original ASR, exclude names, short and conflicting utterances", () => {
  const scores = ranked({
    en: 14.02,
    ru: 12.98,
    fi: 12.83,
    de: 12.72,
    ja: 12.68,
    it: 12.64,
    es: 11.84,
  });
  assert.deepEqual(acousticLanguage(scores, "es", "it"), { source: "it", review: true });
  assert.ok(corroborated("Buon giorno, come stai?", "it", "es"));
  assert.ok(corroborated("Oggi posso avere aiuto per la tessera?", "it", "es"));
  assert.ok(corroborated("Hola, ¿puedo pedir ayuda, por favor?", "es", "it"));
  assert.ok(corroborated("When does my card expire?", "en", "es"));
  for (const input of [
    "",
    "Mario De Santis",
    "Ciao",
    "Ciao ciao ciao",
    "Italian languages",
    "Buon giorno hola gracias come stai",
  ])
    assert.equal(corroborated(input, "it", "es"), false, input);
});
