// For short clips the multilingual decoder may be undecided across many
// languages. A plausible pair-local result still needs independent word
// evidence and manual review before any audio is spoken.
export function acousticLanguage(ranked, a, b) {
  const best = ranked[0];
  if (!best || !ranked[1]) throw Error("LANGUAGE_UNCERTAIN");
  const posterior = 1 / ranked.reduce((sum, item) => sum + Math.exp(item.score - best.score), 0);
  const pair = ranked.filter((x) => x.lang === a || x.lang === b);
  if (posterior >= 0.45 && best.score - ranked[1].score >= 0.45) {
    if (best !== pair[0]) throw Error("LANGUAGE_UNCERTAIN");
    return { source: best.lang, review: false };
  }
  if (
    pair.length !== 2 ||
    !markers[a] ||
    !markers[b] ||
    ranked.indexOf(pair[0]) >= 8 ||
    best.score - pair[0].score > 1.6 ||
    pair[0].score - pair[1].score < 0.7 ||
    posterior * Math.exp(pair[0].score - best.score) < 0.045
  )
    throw Error("LANGUAGE_UNCERTAIN");
  return { source: pair[0].lang, review: true };
}

const markers = {
  it: new Set(
    "salve ciao buongiorno buon buonasera giorno oggi grazie arrivederci scusa vorrei vorremmo posso fare sono sei siamo questo questa gli avete quando dove quale cosa come quanto puoi serve prezzo potrei aiuto aiuti bisogno per favore tessera ordine mio mia scade funziona stai state sta parli capisco chiamo chiama voglio devo".split(
      " ",
    ),
  ),
  es: new Set(
    "hola buenos buenas dias tardes noches hoy gracias adios perdona quiero necesito podria soy eres somos tienes tienen donde cual cuanto como estas esta puedo ayuda favor que tengo aqui precio tarjeta pedido cuesta quisiera hablas hablo entiendo llama llamo funciona".split(
      " ",
    ),
  ),
  en: new Set(
    "hello morning afternoon welcome thank good you thanks please goodbye would could can want need like where this which your how much are have what is the does member card order costs today speak understand my name when expire works help".split(
      " ",
    ),
  ),
};
export function corroborated(original, source, other) {
  if (!markers[source] || !markers[other]) return false;
  const tokens = new Set(
    original
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .match(/\p{L}+/gu),
  );
  const evidence = (lang) => [...tokens].filter((word) => markers[lang].has(word)).length;
  return evidence(source) >= 3 && evidence(other) === 0;
}

// Translator input is mono 16 kHz PCM. A one-pole high-pass near 78 Hz
// removes DC and low-frequency rumble without discarding onset samples.
// Operate only on the normalized copy. Reset at each utterance.
export function removeRumble(audio) {
  let previous = 0;
  let filtered = 0;
  for (let i = 0; i < audio.length; i++) {
    const sample = audio[i];
    filtered = 0.97 * (filtered + sample - previous);
    audio[i] = filtered;
    previous = sample;
  }
  return audio;
}

// A short consonant can survive filtering while the language score drops.
// Before asking the operator, compare the unfiltered clip locally at most
// once. Never retry a forced language, a long/slow job, or a technical error.
// No transcript, translation or audio output is emitted by either pass here.
export async function recognizeClip(audio, forced, transcribe, clock = () => performance.now()) {
  const started = clock();
  const clean = removeRumble(audio.slice());
  try {
    return await transcribe(clean);
  } catch (error) {
    if (
      forced ||
      error?.message !== "LANGUAGE_UNCERTAIN" ||
      audio.length > 5 * 16000 ||
      clock() - started > 30000
    )
      throw error;
    const recovered = await transcribe(audio);
    return { ...recovered, review: true };
  } finally {
    clean.fill(0);
  }
}
