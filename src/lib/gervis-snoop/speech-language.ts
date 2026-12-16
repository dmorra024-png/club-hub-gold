/** Language control uses only finalized operator transcripts. Product names,
 * partial STT, conversation history and provider replies are never inputs. */
export type SpokenLanguage = "it" | "es" | "en";
const languageNames: Record<SpokenLanguage, RegExp> = {
  it: /\b(italiano|italian|italiana)\b/,
  es: /\b(espanol|spagnolo|spanish|castellano)\b/,
  en: /\b(inglese|ingles|english)\b/,
};
const locales = Object.keys(languageNames) as SpokenLanguage[];
const plain = (s: string) =>
  s
    .slice(0, 1200)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'@]+/g, " ")
    .trim();
const translator =
  /\b(traduttore|traductor|traduci|traduce|traduire|translator|translate|translation|traduzione|traduccion)\b/;
const negative = /\b(non|no|don't|do not|never|not|nunca|sin cambiar|senza cambiare)\b/;
const request =
  /\b(parla(?:mi|re)?|parliamo|continuiamo|rispondi(?:mi)?|passa(?:re)?|passiamo|habla(?:me|r|mos)?|hablemos|responde(?:me)?|sigamos|cambia|continua(?:mos)?|switch|speak|reply|answer|continue|change|respond|let's talk|let's use|let's keep talking)\b/;
const quoted =
  /\b(si chiama|se llama|called|prodotto|producto|product|marca|brand|cognome|apellido|surname|nome|nombre|name|email|address|indirizzo|direccion|escribe|scrivi|dictate|write)\b/;
export function requestedLanguage(text: string): SpokenLanguage | undefined {
  const s = plain(text);
  if (translator.test(s) || negative.test(s) || !request.test(s)) return;
  const [target, second] = locales.filter((k) => languageNames[k].test(s));
  if (!target || second) return;
  const start = s.search(request);
  if (quoted.test(s.slice(0, start))) return;
  const part = s.slice(start).replace(/all'(?=inglese|italiano)/g, "in ");
  const index = part.search(languageNames[target]);
  if (index < 0 || index > 64 || quoted.test(part.slice(0, index))) return;
  // A language word after a name or as an adjective is not a switch.
  if (
    !/\b(in|en|to|a|al|allo|all'|the|into|del|use|speak|parla|habla|hablamos|hablar|parlami|hablemos|hablame|idioma|lingua|language)\s*$/.test(
      part.slice(0, index),
    )
  )
    return;
  if (
    /\b(english|italian|spanish) (gold|rose|tea|cream|dream|haze|breakfast|product|name|brand)\b/.test(
      part,
    )
  )
    return;
  return target;
}

// A grammatical cue plus supporting words is required. Token sets are
// intentionally biased towards requests. Weak evidence needs a second turn.
const cues: Record<SpokenLanguage, [RegExp, Set<string>]> = {
  it: [
    /\b(puoi|potresti|vorrei|voglio|vorremmo|fammi|mi dici|mi fai|mi apri|apri(?:mi)?|cercami|mostrami|aggiungi|togli|dimmi|prepara(?:mi)?|quanti|quanto|quante|quali|come va|come ti chiami|dove sono|cosa manca|chi ha|abbiamo|mi serve|mi aiuti|per favore|torniamo)\b/,
    new Set(
      "il gli del della degli dei per che con una un nel nella lo alla le sono mi serve puoi vorrei apri nuovo cassa oggi incassato abbiamo manca socio soci come chiami cosa quanto ieri totale ordine dimmi saldo mia vedere aiutarmi fare favore scade questa tessera prodotti magazzino ordine aprire scheda giorno vorresti registrare aggiungi mostra nuovo".split(
        " ",
      ),
    ),
  ],
  es: [
    /\b(puedes|podrias|quisiera|quiero|abre(?:me)?|busca(?:me)?|agrega|anade|muestrame|ensename|dime|cuanto|cuantos|cuantas|cuales|quien|que falta|como estas|como te llamas|donde esta|necesito|por favor|me ayudas|vamos a|tenemos|hemos|volvamos)\b/,
    new Set(
      "el los las que de del con una un en al para me mi por favor puedes quiero abre nuevo socio socios ficha caja hoy cuanto hemos cobrado recaudado tenemos falta ayer hay dime total pedido saldo ayudas ver como te llamas semana tarjeta productos almacen abrir botella agua agrega anade registrar dia".split(
        " ",
      ),
    ),
  ],
  en: [
    /\b(could|would|can you|will you|please|show me|tell me|i need|i want|i'd like|let's|take me|open|find|how|what|what's|who|where|when|which|give me|go back|do we)\b/,
    new Set(
      "i please can you could would will like show the a new an do did we for to have this that is my me of from in tell how many much what what's today yesterday are your name missing open member members product products order stock cash desk drawer sold total balance see card need close list sales report week last club register first search about there who where".split(
        " ",
      ),
    ),
  ],
};
export class LanguageContext {
  private candidate?: SpokenLanguage;
  private previousTurn = -1;
  private lastExplicit = -5;
  decide(transcript: string, current: SpokenLanguage, turn: number) {
    const text = plain(transcript);
    const target = requestedLanguage(text);
    if (target) {
      this.candidate = undefined;
      this.lastExplicit = turn;
      return target;
    }
    if (
      !text ||
      text.includes("@") ||
      translator.test(text) ||
      locales.some((k) => languageNames[k].test(text)) ||
      /\b(dni|nie|spelling|lettera|letra|surname|cognome|apellido|si chiama|se llama|first name|last name|marca|brand|chiocciola|arroba)\b/.test(
        text,
      )
    )
      return;
    const tokens = new Set(text.split(" "));
    if (tokens.size < 3) return;
    const scores = locales
      .map((lang) => {
        const [grammar, words] = cues[lang];
        const count = [...tokens].filter((token) => words.has(token)).length;
        return { lang, score: count + (grammar.test(text) ? 3 : 0), cue: grammar.test(text) };
      })
      .sort((a, b) => b.score - a.score);
    const best = scores[0];
    if (!best.cue || best.score < 5 || best.score - scores[1].score < 2) return;
    const repeated =
      this.candidate === best.lang && this.previousTurn !== turn && turn - this.previousTurn <= 2;
    this.previousTurn = turn;
    this.candidate = undefined;
    if (best.lang === current) return;
    if (repeated || (best.score >= 6 && (turn - this.lastExplicit >= 2 || best.score >= 8)))
      return best.lang;
    this.candidate = best.lang;
  }
}
export function languageDirective(lang: SpokenLanguage) {
  // UpdatePrompt is APPENDED by Deepgram. Never resend history, user text or
  // the complete system prompt. Only a fixed server-selected delta is allowed.
  return "\nReply language now: " + { it: "Italian", es: "Spanish", en: "English" }[lang] + ".";
}

/** Only the first operator turn after automatic standby is gated. Foreground mic
 * consent, provider authentication and per-tool permission checks are independent. */
export function addressesSnoop(transcript: string) {
  return /^(?:(?:hey|hi|hello|hola|oye|ehi|ciao|ok|okay) )?snoop(?: |$)/.test(plain(transcript));
}

/** Drop oldest history first. Keep current screen state and the latest exchange,
 * preserving JSON boundaries and reserving room for in-session voice updates. */
export function conversationContext(
  history: readonly { role: string; content: string }[],
  memory: unknown,
  budget: number,
) {
  const turns = history.slice(-10);
  let context = JSON.stringify({ history: turns, memory });
  while (context.length > budget && turns.length) {
    turns.shift();
    context = JSON.stringify({ history: turns, memory });
  }
  return context.length <= budget
    ? context
    : JSON.stringify({ history: [], requires_workspace_check: true });
}
