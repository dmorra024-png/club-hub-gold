/** Parse an isolated integer, never arbitrary speech or a sequence of identifiers.
 * Each group has one grammar. In particular "dos tres" is not five or 23. */
const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/gu, " ");

const small = {
  it: "zero uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove".split(
    " ",
  ),
  es: "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve".split(
    " ",
  ),
  en: "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  ),
};
type Language = keyof typeof small;
const tens = {
  it: "venti trenta quaranta cinquanta sessanta settanta ottanta novanta".split(" "),
  es: "veinte treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(" "),
  en: "twenty thirty forty fifty sixty seventy eighty ninety".split(" "),
};
const hundreds = {
  it: "cento duecento trecento quattrocento cinquecento seicento settecento ottocento novecento".split(
    " ",
  ),
  es: "ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos".split(
    " ",
  ),
  en: small.en.slice(1, 10).map((word) => word + " hundred"),
};

function underHundred(language: Language) {
  const values = new Map(small[language].map((word, i) => [word, i]));
  if (language !== "en") {
    values.set("un", 1);
    values.set("una", 1);
  }
  for (const [index, ten] of tens[language].entries()) {
    const n = (index + 2) * 10;
    values.set(ten, n);
    for (const [unit, word] of small[language].slice(0, 10).entries()) {
      if (unit === 0) continue;
      if (language === "it") {
        const stem = unit === 1 || unit === 8 ? ten.slice(0, -1) : ten;
        values.set(stem + word, n + unit);
        values.set(ten + " " + word, n + unit);
      } else if (language === "es") {
        values.set(n === 20 ? "veinti" + word : ten + " y " + word, n + unit);
        if (unit === 1) values.set(n === 20 ? "veintiun" : ten + " y un", n + unit);
      } else {
        values.set(ten + " " + word, n + unit);
        values.set(ten + "-" + word, n + unit);
      }
    }
  }
  return values;
}
const pairs = { it: underHundred("it"), es: underHundred("es"), en: underHundred("en") };

function group(value: string, language: Language): number | null {
  const pair = pairs[language].get(value);
  if (pair !== undefined) return pair;
  if (language === "es" && value === "cien") return 100;
  for (const [index, hundred] of hundreds[language].entries()) {
    // Italian elides the final vowel in, for example, "centottanta".
    const stem =
      language === "it" && value.startsWith(hundred.slice(0, -1) + "ott")
        ? hundred.slice(0, -1)
        : hundred;
    if (!value.startsWith(stem)) continue;
    const tail = value.slice(stem.length);
    const base = (index + 1) * 100;
    if (!tail) return base;
    if (language !== "it" && !tail.startsWith(" ")) return null;
    const rest = pairs[language].get(
      language === "en" ? tail.replace(/^ (?:and )?/, "") : tail.trimStart(),
    );
    return rest ? base + rest : null;
  }
  return null;
}

function integerWords(value: string, language: Language): number | null {
  const thousand =
    language === "it"
      ? /^(?:mille|(.+?) ?mila) ?(.*)$/
      : language === "es"
        ? /^(?:(.+?) )?mil(?: (.+))?$/
        : /^(.+?) thousand(?: (?:and )?(.+))?$/;
  const match = thousand.exec(value);
  if (!match) return group(value, language);
  const multiplier = match[1] ? group(match[1], language) : 1;
  const remainder = match[2] ? group(match[2], language) : 0;
  if (!multiplier || remainder === null || (match[2] && !remainder)) return null;
  return multiplier * 1000 + remainder;
}

export function voiceInteger(raw: string): number | null {
  if (raw.length > 120) return null;
  const value = normalize(raw);
  if (/^\d{1,6}$/.test(value)) return Number(value);
  if (!/^[a-z]+(?:[ -][a-z]+)*$/.test(value)) return null;
  return integerWords(value, "it") ?? integerWords(value, "es") ?? integerWords(value, "en");
}

/** Digit-by-digit values stay strings, including all leading zeros. */
export function voiceDigit(word: string): string | undefined {
  if (/^\d$/.test(word)) return word;
  const value = pairs.it.get(word) ?? pairs.es.get(word) ?? pairs.en.get(word);
  return value !== undefined && value < 10 ? String(value) : undefined;
}

export function voiceFraction(text: string, precision: 2 | 3): string | null {
  const parts = text.split(" ").map(voiceDigit);
  const digits = /^\d+$/.test(text)
    ? text
    : parts.every((value) => value !== undefined)
      ? parts.join("")
      : String(voiceInteger(text) ?? "");
  return digits.length && digits.length <= precision ? digits : null;
}

export function voiceDecimal(raw: string): number | null {
  const value = normalize(raw);
  const parts = value.split(/(?: (?:virgola|coma|punto|point) |[.,])/);
  const whole = voiceInteger(parts[0]);
  if (whole === null || parts.length > 2) return null;
  if (parts.length === 1) return whole;
  const tail = voiceFraction(parts[1], 2);
  return tail === null ? null : Number(whole + "." + tail);
}
