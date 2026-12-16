import { z } from "zod";

/** Exact individually spoken letters; never guess a surname from phonetics.
 * Only applied to an explicitly voice-owned field by the browser draft port.
 */
const Letter = z.string().regex(/^[\p{L}]$/u);
export function spelledSurname(letters: readonly string[]): string {
  const validated = z.array(Letter).min(2).max(60).parse(letters);
  const text = validated.join("").normalize("NFC");
  // No whitespace, punctuation, or inserted suffixes are ever inferred.
  if (!/^[\p{L}]{2,60}$/u.test(text)) throw Error("SNOOP_SURNAME_SPELLING_UNCLEAR");
  return text[0].toLocaleUpperCase("es") + text.slice(1);
}

/** One letter with optional corroborating spelling cue. A conflicting cue is
 * ambiguous, even if a model proposes a plausible replacement. */
export function dictatedLetter(raw: string): string | null {
  const match = /^(\p{L})(?: (?:come|como|de|as in|for) (\p{L})\p{L}*)?$/iu.exec(
    raw.normalize("NFC"),
  );
  if (!match || (match[2] && match[1].toLowerCase() !== match[2].toLowerCase())) return null;
  return match[1];
}

/** Apply a clearly located single-letter correction to the supplied surname.
 * Caller must check that the active draft is still voice-owned. No history,
 * dictionary lookup, or phonetic surname reconstruction is involved. */
export function correctSurnameLetter(utterance: string, current: string): string | null {
  if (!utterance || utterance.length > 240 || current.length > 120) return null;
  const surname = current.normalize("NFC");
  if (!/^\p{L}+(?:[’' -]\p{L}+)*$/u.test(surname)) return null;
  const letters = Array.from(surname);
  let text = utterance.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/[.!]$/, "").trim();
  if (text.toLowerCase().startsWith(surname.toLowerCase() + ","))
    text = text.slice(surname.length + 1).trim();
  const position =
    /^(?:(?:cambia|correggi|corrige|change|replace) )?(?:l['’]|la |the )?(ultima|última|last|prima|primera|first) (?:lettera|letra|letter)(?: del (?:cognome|apellido)| of the surname)?[,:]? (?:[eè] |es |in |con |is |to |with )?(.+)$/iu.exec(
      text,
    );
  let index: number;
  let replacement: string | null;
  if (position) {
    index = /^(?:ultima|última|last)$/iu.test(position[1]) ? letters.length - 1 : 0;
    replacement = dictatedLetter(position[2]);
  } else {
    const change =
      /^(?:cambia|sostituisci|sustituye|change|replace) (?:la |the )?(\p{L}) (?:con|por|with|to) (?:la |the )?(.+)$/iu.exec(
        text,
      );
    if (!change) return null;
    const previous = change[1].toLowerCase();
    const matches = letters.map((l) => l.toLowerCase());
    index = matches.indexOf(previous);
    if (index < 0 || index !== matches.lastIndexOf(previous)) return null;
    replacement = dictatedLetter(change[2]);
  }
  if (!replacement) return null;
  const original = letters[index];
  const next =
    original === original.toUpperCase() ? replacement.toUpperCase() : replacement.toLowerCase();
  if (!/^\p{L}$/u.test(next) || original === next) return null;
  letters[index] = next;
  return letters.join("");
}
