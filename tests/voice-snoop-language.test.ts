import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionBridge } from "../src/lib/gervis-snoop/session-bridge.server.ts";
import {
  addressesSnoop,
  conversationContext,
  LanguageContext,
  languageDirective,
  requestedLanguage,
  type SpokenLanguage,
} from "../src/lib/gervis-snoop/speech-language.ts";
import { agentSettings } from "../src/lib/voice/agent-settings.server.ts";
import { gatewayEvent } from "../src/lib/voice/gateway-events.ts";
import type { AccountAccess } from "../src/lib/access-context.ts";

const user: AccountAccess = {
  status: "active",
  role: "admin",
  clubId: "00000000-0000-4000-8000-000000000123",
  clubName: "Test",
  clubLogo: null,
  permissions: ["manage_members", "use_cash", "manage_products"],
};
const requests: [string, SpokenLanguage][] = [
  ["Parlami in italiano", "it"],
  ["Ahora hablamos en español", "es"],
  ["Switch to English", "en"],
  ["Continuiamo in italiano", "it"],
  ["Háblame en castellano", "es"],
  ["Let's continue in English", "en"],
  ["Snoop, potresti passare all’inglese?", "en"],
  ["Can you respond in Spanish, please?", "es"],
  ["Snoop, háblame en italiano y abre la caja", "it"],
  ["Rispondimi in spagnolo per favore", "es"],
];
for (const [text, lang] of requests)
  test("Voice selection " + text, () => assert.equal(requestedLanguage(text), lang));
for (const text of [
  "English Breakfast",
  "English Rose",
  "Italian",
  "Spanish",
  "London Calling",
  "El apellido es García",
  "Castellano",
  "Mechad",
  "Snoop, scrivi Switch to English",
  "Non parlarmi in inglese",
  "No cambies al español",
  "Apri il traduttore spagnolo inglese",
  "Translate this into English",
  "Il prodotto si chiama English Tea",
  "Vive a Palma",
  "Switch to English Breakfast",
  "I want Spanish or English",
  "Snoop, aggiungi OG Kush",
  "mario punto rossi chiocciola gmail punto com",
]) {
  test("No language change for " + text, () => {
    const detector = new LanguageContext();
    for (let i = 0; i < 3; i++) assert.equal(detector.decide(text, "it", i), undefined);
  });
}
test("Spontaneous multilingual requests, foreign names, and repeated weaker evidence", () => {
  const d = new LanguageContext();
  assert.equal(d.decide("¿Cuánto hemos recaudado hoy?", "it", 1), "es");
  assert.equal(d.decide("Coca-Cola", "es", 2), undefined);
  assert.equal(d.decide("Would you show me the cash report?", "es", 3), "en");
  assert.equal(d.decide("Quanti soci abbiamo registrato oggi?", "en", 4), "it");
  assert.equal(d.decide("Mi serve aiuto", "en", 5), undefined);
  assert.equal(d.decide("Mi serve assistenza", "en", 6), "it");
});
test("Only Snoop as a standalone address can wake an idle session", () => {
  for (const t of ["Snoop", "Snoop, apri la cassa", "Hey SNOOP!", "¡Hola, Snoop!", "Ehi Snoop"])
    assert.equal(addressesSnoop(t), true, t);
  for (const t of ["What is Snoop?", "Jarvis", "Gervis", "Snoopy", "Apri socio", "unsnoop"])
    assert.equal(addressesSnoop(t), false, t);
});
test("SNOOP is the sole voice identity, one multilingual recognizer and no command injection in language deltas", () => {
  for (const lang of ["es", "it", "en"] as const) {
    const { agent } = agentSettings(lang, 48000, undefined, true, true, true);
    assert.match(agent.think.prompt, /say exactly “Snoop”/);
    assert.doesNotMatch(agent.think.prompt, /\b(gervis|jarvis)\b/i);
    assert.ok(agent.listen.provider.keyterms.includes("SNOOP"));
    assert.deepEqual(new Set(agent.listen.provider.language_hints), new Set(["it", "en", "es"]));
    assert.match(languageDirective(lang), /^\nReply language now: (Spanish|Italian|English)\.$/);
  }
});
test("Long conversation restore keeps valid latest context and reserves prompt space", () => {
  const history = Array.from({ length: 20 }, (_, i) => ({
    role: "user",
    content: "x".repeat(1180) + String(i),
  }));
  const memory = { screen: "member_create" };
  const context = conversationContext(history, memory, 7200);
  assert.ok(context.length <= 7200);
  assert.deepEqual(JSON.parse(context).memory, memory);
  assert.equal(JSON.parse(context).history.at(-1).content, history.at(-1)!.content);
  assert.equal(history.length, 20);
});
function fixture(change?: (l: SpokenLanguage) => void) {
  const app: Record<string, unknown>[] = [],
    provider: Record<string, unknown>[] = [],
    changes: SpokenLanguage[] = [];
  let turn = 1;
  const bridge = new SessionBridge("es", {
    app: (m) => {
      gatewayEvent.parse(m);
      app.push(m);
    },
    provider: (m) => provider.push(JSON.parse(String(m.content))),
    change: (lang) => {
      changes.push(lang);
      change?.(lang);
    },
    turn: () => turn,
    reference: (x) => x,
  });
  return { bridge, app, provider, changes, next: () => turn++ };
}
const call = { name: "snoop_language", id: "a", arguments: '{"language":"it"}' };
test("Observer + provider language tool coalesce, dual ACK can be reversed, independent of mounted form receipt", () => {
  const { bridge, app, provider, changes } = fixture();
  try {
    bridge.start(
      { name: "snoop_workspace", id: "q", arguments: '{"operation":"form_status"}' },
      "Cosa manca?",
      user,
    );
    bridge.observe("Parlami in italiano", user);
    bridge.start(call, "Parlami in italiano", user);
    assert.deepEqual(changes, ["it"]);
    bridge.providerUpdate("PromptUpdated");
    bridge.providerUpdate("PromptUpdated");
    assert.equal(bridge.language, "es");
    assert.equal(provider.length, 0);
    assert.equal(app.length, 1);
    bridge.providerUpdate("SpeakUpdated");
    assert.equal(bridge.language, "it");
    assert.equal(app.at(-1)?.type, "AppLanguage");
    assert.equal(provider[0].status, "applied");
    assert.equal(provider[0].persisted, false);
    bridge.receive({
      type: "AppWorkspaceResult",
      id: app[0].id,
      result: { status: "unavailable" },
    });
    assert.equal(provider.length, 2);
  } finally {
    bridge.dispose();
  }
});
test("Serial changes do not mix provider ACKs", () => {
  const { bridge, changes, next } = fixture();
  try {
    bridge.observe("Parlami in italiano", user);
    next();
    bridge.observe("Switch to English", user);
    assert.deepEqual(changes, ["it"]);
    bridge.providerUpdate("SpeakUpdated");
    bridge.providerUpdate("PromptUpdated");
    assert.deepEqual(changes, ["it", "en"]);
    bridge.providerUpdate("SpeakUpdated");
    assert.equal(bridge.language, "it");
    bridge.providerUpdate("PromptUpdated");
    assert.equal(bridge.language, "en");
  } finally {
    bridge.dispose();
  }
});
test("Failure to signal provider leaves account language unchanged", () => {
  const { bridge, app, provider } = fixture(() => {
    throw Error("provider");
  });
  bridge.start(call, "Parlami in italiano", user);
  assert.equal(provider[0].reason, "unavailable");
  assert.equal(app[0].type, "AppLanguageUnverified");
  assert.equal(bridge.language, "es");
  bridge.dispose();
});
test("No authorization, no order, no disclosure. Respond only to matching draft receipt.", () => {
  const { bridge, app, provider, next } = fixture();
  try {
    const order = {
      name: "snoop_order_draft",
      id: "o",
      arguments: '{"operation":"open","member_number":"25"}',
    };
    bridge.start(order, "", { ...user, permissions: ["manage_members"] });
    assert.equal(provider.at(-1)?.reason, "permission");
    assert.equal(app.length, 0);
    bridge.start(order, "", user);
    const valid = {
      type: "AppOrderDraftResult",
      id: app[0].id,
      result: {
        ok: true,
        status: "opened",
        lines: 0,
        total_cents: 0,
        unit: "EUR",
        persisted: false,
        discount: "none",
        manual_confirmation_required: true,
      },
    };
    bridge.receive({ ...valid, id: crypto.randomUUID() });
    bridge.receive({ ...valid, result: { ...valid.result, persisted: true } });
    assert.equal(provider.length, 1);
    next();
    bridge.receive(valid);
    assert.equal(provider.at(-1)?.reason, "superseded");
  } finally {
    bridge.dispose();
  }
});
