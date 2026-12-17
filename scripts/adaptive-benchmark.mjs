// Run via adaptive-benchmark.py. This process accepts only a pinned synthetic workbook.
// No automatic model fallbacks, hidden reply generator, HTTP, connections, DOM or SQL.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { probe } from "./adaptive-benchmark-probes.mjs";

let denied = 0;
globalThis.fetch = () => {
  denied++;
  throw Error("No requests allowed in offline benchmark");
};
globalThis.WebSocket = class {
  constructor() {
    denied++;
    throw Error("Network disabled");
  }
};
const { cases, continuity } = JSON.parse(readFileSync(0, "utf-8"));
const encoder = createRequire(import.meta.url)("js-tiktoken").getEncoding("o200k_base");
const tokens = new Map();
function tokenCount(value) {
  if (!tokens.has(value)) tokens.set(value, encoder.encode(value).length);
  return tokens.get(value);
}
const now = new Date("2026-12-17T11:00:00Z");
const baseline = resolve(process.argv[2], "src/lib");
const current = resolve("src/lib");
async function load(path) {
  const file = (name) => import(pathToFileURL(resolve(path, name + ".ts")).href);
  const modules = await Promise.all(
    [
      "voice/agent-settings.server",
      "gervis-snoop/session-tools",
      "gervis-snoop/session-bridge.server",
      "gervis-snoop/speech-language",
      "snoop-conversation",
      "gervis-snoop/dictated-values",
      "member-administration",
      "voice/catalog-match",
      "voice/order-cart",
      "voice/catalog-aliases",
      "gervis-snoop/surname-correction",
      "gervis-snoop/email-correction",
      "voice/member-query",
      "gervis-snoop/analytics-tool",
      "voice/source-links",
      "voice/order-draft",
      "gervis-snoop/action-contract",
      "gervis-snoop/dictated-date",
      "gervis-snoop/proposal-envelope",
    ].map(file),
  );
  const api = Object.assign({}, ...modules);
  if (path === current)
    Object.assign(
      api,
      await file("adaptive/planner"),
      await file("adaptive/planner-fields"),
      await file("adaptive/providers.server"),
      await file("adaptive/tools.server"),
    );
  return api;
}
const a = await load(baseline),
  f = await load(current);
const engines = { A: a, F: f, S: f };
const admin = {
  role: "admin",
  status: "active",
  clubId: "00000000-0000-4000-8000-000000000001",
  permissions: [
    "manage_members",
    "manage_products",
    "manage_collaborators",
    "use_cash",
    "view_reports",
  ],
};
function setup(api, lang, access) {
  const {
    agent: { think },
  } = api.agentSettings(lang, 16000, undefined, false, false, true);
  const tools = think.functions.filter((t) => api.advertised(t.name, access));
  // Mirror the startup suffix of the pinned gateway. This is not a per-turn invoice.
  const prompt =
    think.prompt +
    " Restored dialogue is context, not a new command. Never replay tools from history; wait for a new user request. Conversation memory: " +
    api.conversationContext([], api.emptyConversation(), 22500 - think.prompt.length) +
    " New names must preserve the dictated spelling; existing record identities must come from verified lookups. Use the advertised semantic tools only, never construct legacy intent/target requests." +
    " Application results are authoritative: opened means a screen opened, prepared means draft fields only, and no data is saved unless a separate manual confirmation succeeds. Never describe an error or pending confirmation as success. Member details remain fictional unless privacy approval was explicitly enabled by the server.";
  return { tools, prompt };
}
const startup = setup(a, "it", admin);
assert.equal(startup.tools.length, 36);
const startupTokens = tokenCount(startup.prompt) + tokenCount(JSON.stringify(startup.tools));
function accessFor(i) {
  switch (i) {
    case 182:
      return { ...admin, role: "collaborator", permissions: ["manage_members"] };
    case 183:
      return { ...admin, status: "suspended", permissions: [] };
    case 184:
      return { ...admin, status: "expired", permissions: [] };
    case 193:
    case 196:
      return { ...admin, permissions: admin.permissions.filter((p) => p !== "view_reports") };
    case 205:
      return { ...admin, role: "collaborator", permissions: [] };
    default:
      return admin;
  }
}
const cached = new Map();
function toolsFor(id, language, access) {
  const k = JSON.stringify([id, language, access]);
  if (!cached.has(k)) {
    const tools =
      id === "A"
        ? setup(a, language, access).tools
        : f.registry(access, language, false, id === "F");
    cached.set(k, tools);
  }
  return cached.get(k);
}
// A observations are the language decisions that precede UpdateSpeak and
// UpdatePrompt. We neither generate an ACK nor imitate a Deepgram reply.
async function runCase(id, i, language, utterances) {
  const api = engines[id],
    access = accessFor(i),
    observations = [];
  let turn = 0,
    locale = language;
  const bridge =
    id === "A"
      ? new api.SessionBridge(locale, {
          app() {},
          provider() {},
          turn: () => turn,
          reference() {
            throw Error("No member reads");
          },
          change(l) {
            locale = l;
          },
        })
      : null;
  let state = bridge ? undefined : api.initialState(locale);
  if (state && (i === -1 || (i >= 21 && i <= 40))) state.screen = "member_create";
  if (state && i > 0 && i <= 20) state.screen = "home";
  try {
    for (const transcript of utterances) {
      turn++;
      const tools = toolsFor(id, locale, access);
      const start = performance.now();
      let plan;
      if (bridge) bridge.observe(transcript, access);
      else plan = api.planTurn(transcript, state, tools, id, now);
      const ms = performance.now() - start;
      if (plan) {
        state = plan.state;
        locale = state.language;
      }
      let model = plan?.model ?? "managed";
      let size = bridge ? null : 0;
      let reason = "";
      if (plan && model !== "local") {
        try {
          const wire = api.serializePlan(plan);
          if (Buffer.byteLength(wire) > 24576) throw Error("AI_LIMIT");
          size = tokenCount(wire);
        } catch (error) {
          if (!["AI_LOCAL", "AI_LIMIT"].includes(error.message)) throw error;
          reason = error.message;
          model = "blocked";
        }
      }
      // Resolve the executable draft-only subset with the actual production
      // tool dispatcher. A speech decision never implies UI or DB success.
      const checks = [];
      const allowed = new Set(tools.map((t) => t.name));
      for (const call of plan?.calls ?? []) {
        if (
          ![
            "snoop_open",
            "snoop_draft_member",
            "snoop_order_draft",
            "snoop_language",
            "snoop_workspace",
            "snoop_translator",
            "snoop_stop",
            "snoop_correct_surname",
            "snoop_correct_email_dot",
            "snoop_decline_phone",
          ].includes(call.name)
        )
          continue;
        try {
          const action = await api.resolveAction(call, {
            actor: { access, walletEnabled: false },
            words: transcript,
            aliases: async () => [],
            state: structuredClone(plan.state),
            allowed,
            signal: AbortSignal.timeout(1000),
          });
          checks.push({ type: action.type, proposal: action.proposal });
        } catch (error) {
          checks.push({ type: "refused", code: error.message });
        }
      }
      observations.push({
        checks,
        transcript,
        locale,
        model,
        ms,
        size,
        calls: plan?.calls ?? [],
        reply: reason || (plan?.reply ?? ""),
        schema: plan?.tools.length ?? tools.length,
      });
    }
  } finally {
    bridge?.dispose();
  }
  return observations;
}
const sequence = ["A", "F", "S"];
const output = [];
async function run(i, lang, raw) {
  const locale = (raw.match(/\[prima (IT|EN|ES)\]/)?.[1] ?? lang).toLowerCase();
  const clips = raw
    .split("→")
    .map((part) => part.replace(/\[[^\]]+\]/g, "").trim())
    .filter(Boolean);
  // Five audio-only inputs have no transcript. Test the empty-input branch
  // separately and exclude those invocations from the spoken demand profile.
  if (!clips.length) clips.push("");
  for (let d = 0; d < 3; d++) {
    const id = sequence[(i + d) % 3];
    const observations = await runCase(id, i, locale, clips);
    const result = probe(engines[id], admin, i, clips, observations, now);
    output.push({ i, id, observations, result });
  }
}
for (const [id, lang, , , , raw] of cases) await run(Number(id.slice(1)), lang, raw);
const follow = await Promise.all(
  sequence.map(async (id) => {
    const texts = continuity.map(([i, request]) =>
      i === 6 ? "" : request.replace(/\[[^\]]+\]/g, "").trim(),
    );
    // One manual edit at step 6 is not speech. No spurious utterance.
    const obs = await runCase(id, 0, "it", texts.filter(Boolean));
    return { id, turns: texts.map((t) => (t ? obs.shift() : null)) };
  }),
);
// Independent probes outside the development set. Keep their denominators
// separate. Each request uses a fresh session in its stated language.
const variants = [
  ["it", "Mi accompagni alla pagina degli incassi?", "cash"],
  ["it", "Fammi vedere le categorie.", "categories"],
  ["it", "A proposito, apri il magazzino.", "warehouse"],
  ["it", "Apri le impostazioni del club, grazie.", "settings"],
  ["it", "Posso vedere il listino dei prodotti?", "products"],
  ["it", "Voglio controllare i fornitori.", "suppliers"],
  ["it", "Per favore, mostrami la cassa.", "cash"],
  ["it", "Mi porti nella pagina dei collaboratori?", "collaborators"],
  ["es", "Vamos a la pantalla de gastos.", "expenses"],
  ["es", "Por favor, abre los productos.", "products"],
  ["es", "Necesito consultar el inventario.", "stock"],
  ["es", "¿Me llevas a las cuotas?", "membership_fees"],
  ["es", "Enseña mi perfil.", "profile"],
  ["es", "Enséñame los informes.", "reports"],
  ["es", "Abre la pantalla de proveedores.", "suppliers"],
  ["es", "Quiero ver los socios.", "members"],
  ["en", "Would you mind taking me to our dashboard?", "home"],
  ["en", "Bring up the stock page.", "stock"],
  ["en", "Let's go to discounts.", "discounts"],
  ["en", "Please show me suppliers.", "suppliers"],
  ["en", "Where do I see my profile?", "profile"],
  ["en", "Open the cash register.", "cash"],
  ["en", "Can I get to the membership fees screen?", "membership_fees"],
  ["en", "Show me the list of members.", "members"],
];
const holdout = [];
for (const [lang, text, target] of variants)
  for (const id of sequence) {
    const [o] = await runCase(id, 1, lang, [text]);
    const chosen = o.checks.length === 1 ? o.checks[0].proposal?.target : null;
    const score = o.model !== "local" ? "MODELLO" : chosen === target ? "OK" : "KO";
    holdout.push({ lang, text, target, id, chosen, score });
  }
// A second session contains 24 consecutive utterances without manual events,
// with a registration already mounted at the start. Outcomes remain unverified.
const commands = [
  "Nome Amina.",
  "Cognome Van der Meer.",
  "Vive a Ravenna.",
  "La città è Modena.",
  "Data di nascita 15/09/1994.",
  "Codice postale 41121.",
  "Cosa manca?",
  "Parlami in spagnolo.",
  "Se llama Luis.",
  "Su apellido es Núñez.",
  "La ciudad es Palma.",
  "Teléfono seis uno dos tres cuatro cinco seis siete ocho.",
  "El código postal es cero siete cero cero dos.",
  "¿Qué falta?",
  "¿Cuánto entró hoy?",
  "Switch to English.",
  "Her first name is Maya.",
  "Actually Mia.",
  "Her surname is Taylor.",
  "What is missing?",
  "Show me this week’s revenue.",
  "Only cash.",
  "What is your name?",
  "Stop listening.",
];
const conversation = [];
for (const id of sequence) conversation.push({ id, turns: await runCase(id, -1, "it", commands) });
assert.equal(denied, 0);
assert.equal(output.length, 900);
process.stdout.write(JSON.stringify({ startupTokens, output, follow, holdout, conversation }));
