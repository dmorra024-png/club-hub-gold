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
test("The local 16 kHz high-pass removes rumble without clipping the first consonant or carrying state", async () => {
  const { removeRumble } = await import("../public/translator-language.js");
  const tone = (hz) =>
    Float32Array.from({ length: 16000 }, (_, i) => 0.25 * Math.cos((2 * Math.PI * hz * i) / 16000));
  const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
  const voice = removeRumble(tone(350));
  assert.equal(voice.length, 16000);
  assert.ok(voice[0] > 0.24);
  assert.ok(rms(voice) > 0.16);
  assert.ok(rms(removeRumble(tone(20))) < 0.05);
  assert.deepEqual(voice, removeRumble(tone(350)));
});
test("Uncertain short audio receives one local comparison and always requires review", async () => {
  const { recognizeClip } = await import("../public/translator-language.js");
  const audio = new Float32Array(16000).fill(0.25);
  let n = 0;
  const result = await recognizeClip(audio, undefined, async (input) => {
    n++;
    if (n === 1) {
      assert.notEqual(input, audio);
      throw Error("LANGUAGE_UNCERTAIN");
    }
    assert.equal(input, audio);
    assert.equal(input[42], 0.25);
    return { source: "it", original: "Quanto costa il biglietto?", review: false };
  });
  assert.equal(result.review, true);
  assert.equal(n, 2);
});
test("Local comparison never loops or retries technical errors, slow/long jobs or forced direction", async () => {
  const { recognizeClip } = await import("../public/translator-language.js");
  for (const [lang, error, seconds, time, expected] of [
    [undefined, "LANGUAGE_UNCERTAIN", 1, 10, 2],
    ["it", "LANGUAGE_UNCERTAIN", 1, 10, 1],
    [undefined, "LANGUAGE_UNCERTAIN", 6, 10, 1],
    [undefined, "LANGUAGE_UNCERTAIN", 1, 31000, 1],
    [undefined, "LOCAL_TIMEOUT", 1, 10, 1],
  ]) {
    let n = 0;
    await assert.rejects(
      recognizeClip(
        new Float32Array(16000 * seconds),
        lang,
        async () => {
          n++;
          throw Error(error);
        },
        () => n * time,
      ),
      { message: error },
    );
    assert.equal(n, expected);
  }
});
