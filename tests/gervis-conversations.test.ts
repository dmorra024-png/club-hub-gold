import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceDestinations, type VoiceDestination } from "../src/lib/voice/destinations.ts";
import { compileGervisAction } from "../src/lib/gervis-snoop/action-contract.ts";
import { conversationAllowed, targetPath } from "../src/lib/snoop-conversation.ts";
import {
  applicationPorts,
  voiceOwner,
  type VoicePort,
} from "../src/lib/voice/application-ports.ts";
import { applyDeepgramDraft } from "../src/lib/deepgram-draft-actions.ts";
import { spokenMemberQuery, suggestMembers } from "../src/lib/voice/member-query.ts";
import { SessionBridge } from "../src/lib/gervis-snoop/session-bridge.server.ts";
import { summarizeForm } from "../src/lib/gervis-snoop/workspace.ts";
import {
  advertised,
  explicitLanguage,
  translationPair,
} from "../src/lib/gervis-snoop/session-tools.ts";
import { gervisReadFailure } from "../src/lib/gervis-snoop/read-arguments.ts";
import type { AccountAccess } from "../src/lib/access-context.ts";

// The model's tool choices are fixtures. The compiler, access checks, port updates,
// conversation state, recovery, search normalization and privacy checks are real.
// Do not use this dataset to report a live model's intent recognition rate.
const access: AccountAccess = {
  status: "active",
  role: "admin",
  clubId: "00000000-0000-4000-8000-000000000123",
  clubName: "Test",
  clubLogo: null,
  permissions: [
    "manage_members",
    "manage_products",
    "manage_collaborators",
    "view_reports",
    "use_cash",
  ],
};
const owner = voiceOwner("test-operator", access.clubId!);
const utterances = new Set<string>();
function distinct(group: string, phrase: string, fn: () => void | Promise<void>) {
  assert(!utterances.has(phrase), phrase);
  utterances.add(phrase);
  test(group + " | " + phrase, fn);
}
const navigation: [VoiceDestination, string, ...string[]][] = [
  ["home", "Portami alla pagina iniziale", "Volvamos al inicio", "Back to my dashboard"],
  ["members", "Mostrami la lista dei soci", "Open the members directory"],
  [
    "member_create",
    "Aprimi un nuovo socio",
    "Quisiera dar de alta a una socia",
    "Could you bring up the signup form?",
  ],
  ["member_import", "Vorrei caricare il file dei soci", "Enséñame dónde importar socios"],
  ["access_control", "Andiamo al controllo accessi", "Open the check-in screen"],
  ["products", "Ver los productos", "Take me to the catalogue"],
  ["product_create", "Mi serve la scheda di un nuovo prodotto", "Quiero añadir un producto"],
  ["categories", "Mostra le categorie", "Where can I create a category?"],
  ["stock", "Fammi vedere lo stock", "Show our inventory"],
  ["warehouse", "Vai al magazzino", "Ver el almacén"],
  ["cash", "Fammi vedere la cassa di oggi", "Llévame a caja", "Open the register view"],
  ["cash_report", "Apri il rapporto di cassa", "Quiero ver el informe de caja"],
  ["reports", "Portami ai rapporti", "Show me the reports page"],
  ["activity", "Vai alle attività", "Abrir el registro de actividad"],
  ["finances", "Apri le finanze", "Take me to finance"],
  ["expenses", "Vorrei vedere la pagina delle spese", "Ver gastos"],
  ["suppliers", "Apri l'elenco dei fornitori", "Open the supplier tab"],
  ["purchases", "Muéstrame las compras"],
  ["collaborators", "Fammi vedere i collaboratori", "Show me the staff page"],
  ["membership_fees", "Quiero ver las cuotas", "Open membership fees"],
  ["discounts", "Vai agli sconti", "Ir a descuentos"],
  ["profile", "Go to my profile"],
  ["devices", "¿Dónde configuro los dispositivos?"],
  ["personalizations", "Apri le personalizzazioni"],
  ["settings", "Show settings"],
  ["general_settings", "Abre ajustes generales"],
  ["membership_settings", "Vai alla configurazione delle iscrizioni"],
  ["wallet_settings", "Ajustes del monedero"],
  ["theme_settings", "Take me to the appearance settings"],
];
for (const [section, ...phrases] of navigation)
  for (const phrase of phrases)
    distinct("navigation", phrase, () => {
      const result = compileGervisAction("snoop_open", { section }, false, phrase);
      assert(result.ok, JSON.stringify(result));
      assert.equal(result.proposal.intent, "navigate");
      assert.equal(result.proposal.target, section);
      assert.equal(targetPath[result.proposal.target!], voiceDestinations[section]);
      assert(conversationAllowed(access, result.proposal));
      assert.deepEqual(result.proposal.member, {});
    });
assert(utterances.size >= 50, String(utterances.size));

type Patch = Record<string, string>;
const entries: [string, Patch][] = [
  ["Si chiama Alessandro De Santis", { first_name: "Alessandro", last_name: "De Santis" }],
  ["No, il cognome è Rossetti", { last_name: "Rossetti" }],
  ["È nato il quattordici maggio del millenovecentonovanta", { birth_date: "1990-05-14" }],
  ["Vive a Palma", { city: "Palma" }],
  ["Via dei Tigli numero quattro", { address: "Via dei Tigli 4" }],
  ["Correggi il CAP in 07001", { postal_code: "07001" }],
  ["Lo presenta il socio duecentotrentacinque", { avalador_member_number: "235" }],
  ["Anzi, è il socio numero 0024", { avalador_member_number: "0024" }],
  ["Si chiama José Luis", { first_name: "José Luis" }],
  ["Metti Álvarez-Núñez", { last_name: "Álvarez-Núñez" }],
  ["Scegli quota annuale", { plan_name: "Annuale" }],
  ["Telefono più trentaquattro 000111222", { phone: "+34000111222" }],
  ["Aggiorna solo l'indirizzo, Calle del Sol 6", { address: "Calle del Sol 6" }],
  ["La nuova email è alba@example.test", { email: "alba@example.test" }],
  ["Il documento è 00000000T", { dni_number: "00000000T" }],
  ["Ho sbagliato, il nome è Nour", { first_name: "Nour" }],
  ["Metti D'Amico con l'apostrofo", { last_name: "D'Amico" }],
  ["Se llama Inés de la Torre", { first_name: "Inés", last_name: "de la Torre" }],
  ["La fecha correcta es el 29 de febrero del 92", { birth_date: "1992-02-29" }],
  ["En realidad vive en Sóller", { city: "Sóller" }],
  ["Dirección, Plaça Major 2", { address: "Plaça Major 2" }],
  ["Código postal 07100", { postal_code: "07100" }],
  ["Su avalista es el socio 00567", { avalador_member_number: "00567" }],
  ["El número de móvil es 0034600100200", { phone: "0034600100200" }],
  ["Cambia el correo a prueba@example.test", { email: "prueba@example.test" }],
  ["Corrige solo el NIE, X0000000T", { dni_number: "X0000000T" }],
  ["No, su nombre es María José", { first_name: "María José" }],
  ["El segundo apellido también cuenta, García Pérez", { last_name: "García Pérez" }],
  ["Es de València, código 46001", { city: "València", postal_code: "46001" }],
  ["Prefiere la cuota de verano", { plan_name: "Verano" }],
  ["El nombre del avalista es Simón", { avalador_first_name: "Simón" }],
  ["El apellido del avalista es Muñoz", { avalador_last_name: "Muñoz" }],
  ["Perdón, era Muñiz el que avala", { avalador_last_name: "Muñiz" }],
  ["Her name is Maeve O'Connor", { first_name: "Maeve", last_name: "O'Connor" }],
  ["Actually the last name is O’Neill", { last_name: "O’Neill" }],
  ["Put down February twelfth nineteen ninety two", { birth_date: "1992-02-12" }],
  ["She lives in St. John's", { city: "St. John's" }],
  ["The address is 8 North Road", { address: "8 North Road" }],
  ["The postal code is AB1 2CD", { postal_code: "AB1 2CD" }],
  ["Her sponsor is number 00102", { avalador_member_number: "00102" }],
  ["Use the monthly plan", { plan_name: "Monthly" }],
  ["Change the phone to +44000001111", { phone: "+44000001111" }],
  ["Her email is maeve@example.test", { email: "maeve@example.test" }],
  ["The ID is 11111111H", { dni_number: "11111111H" }],
  ["Please change just the first name to Anne-Marie", { first_name: "Anne-Marie" }],
  ["Sorry the last name should read van der Meer", { last_name: "van der Meer" }],
  ["She moved to Berlin, postal code 10115", { city: "Berlin", postal_code: "10115" }],
  ["Try Müller with an umlaut", { last_name: "Müller" }],
  [
    "Set the sponsor's name to Hana Kim",
    { avalador_first_name: "Hana", avalador_last_name: "Kim" },
  ],
  ["Correct her date of birth to June first 1988", { birth_date: "1988-06-01" }],
];
function mounted() {
  const last: Record<string, Patch> = {};
  const current: Patch = {};
  const port: VoicePort = {
    ready: () => true,
    snapshot: () => ({ ...current }),
    patch: (p) => {
      Object.assign(current, p);
    },
    fieldCapabilities: () =>
      Object.fromEntries(
        Array.from(new Set(entries.flatMap(([, patch]) => Object.keys(patch)))).map((key) => [
          key,
          {
            visible: true,
            editable: true,
            required: ["first_name", "last_name", "birth_date"].includes(key),
            type: key === "birth_date" ? "date" : "text",
          },
        ]),
      ),
    manualChecks: () => ({ signature: false }),
  };
  const remove = applicationPorts.register(owner, "member.form", port);
  const send = async (phrase: string, patch: Patch) => {
    const result = compileGervisAction("snoop_draft_member", patch, false, phrase);
    assert(result.ok, JSON.stringify(result));
    return applyDeepgramDraft(result.proposal, {
      access,
      owner,
      path: () => "/soci/nuovo",
      navigate: () => assert.fail("Unexpected navigation"),
      current: () => true,
      last,
      verifyNavigation: true,
      operatorWords: phrase,
    });
  };
  return { current, port, send, remove };
}
assert.equal(entries.length, 50);
for (const [phrase, patch] of entries)
  distinct("registration", phrase, async () => {
    const form = mounted();
    try {
      await form.send("Nome di partenza Ada", { first_name: "Ada" });
      await form.send(phrase, patch);
      assert.deepEqual(form.current, { first_name: "Ada", ...patch });
    } finally {
      form.remove();
    }
  });

const queries: [string, string][] = [
  ["Cercami", "Antonio García"],
  ["Trova il socio", "José María"],
  ["Aprimi la scheda di", "De Luca"],
  ["Per favore cerca la socia", "Angela D'Angelo"],
  ["Potresti cercare il socio", "Ibrahim Saïd"],
  ["Puoi trovare", "Max Müller"],
  ["Vorrei vedere i dati del socio", "Gian Marco"],
  ["Trovami la socia di nome", "Lucía Pérez"],
  ["Mostra la scheda del socio", "Ali Hassan"],
  ["Apri la scheda di", "Río"],
  ["Cerca il socio", "000024"],
  ["Voglio trovare", "Van den Berg"],
  ["Búscame a", "María del Mar"],
  ["Busca al socio", "Pablo Ruiz"],
  ["Abre la ficha de", "Ángeles"],
  ["¿Puedes buscar a", "González"],
  ["Muéstrame el perfil del socio", "Íñigo"],
  ["Quiero encontrar", "François Noël"],
  ["Por favor, encuentra a", "Érika"],
  ["Abre el perfil de", "Anne-Marie"],
  ["Buscar socio de nombre", "Nadia"],
  ["Encuéntrame al socio", "00102"],
  ["Necesito ver la ficha de", "López"],
  ["Abre la ficha del socio", "O’Brian"],
  ["Look up", "Jamie Lee"],
  ["Find me", "Mia Chen"],
  ["Show me the profile of", "João"],
  ["Can you find the member named", "Robin"],
  ["Open the profile of", "Zoë Smith"],
  ["Search for", "Aisha Khan"],
  ["Could you look up member", "0035"],
  ["Please open the member called", "Max O'Neil"],
  ["Would you find", "Søren"],
  ["Find member", "De Santis"],
  ["Show me", "Renée Blanc"],
];
for (const [prefix, name] of queries) {
  const text = prefix + " " + name + "?";
  distinct("search", text, () => {
    const q = spokenMemberQuery(text);
    assert.equal(q, name);
    const result = compileGervisAction("snoop_find_member", { query: q }, false, text);
    assert(result.ok, JSON.stringify(result));
    assert.equal(result.proposal.query, name);
  });
}
for (const [request, a, b] of [
  ["Cerca Mechat", "Mechad", "Mecha"],
  ["Búscame a Garcua", "García", "Garcuao"],
  ["Find Marten", "Martin", "Martens"],
  ["Look up Richardt", "Richard", "Richards"],
  ["Trova Roberta", "Roberto", "Robert"],
]) {
  distinct("disambiguation", request, () => {
    const items = [a, b, "Long-unrelated"].map((last_name) => ({ first_name: "Alex", last_name }));
    assert.deepEqual(suggestMembers(spokenMemberQuery(request), items), items.slice(0, 2));
    assert.deepEqual(suggestMembers("00001", items), []);
  });
}
assert.equal(queries.length + 5, 40);

// Each turn starts with an existing draft. A manual change and an unrelated read
// intervene before the next utterance. Do not lose or disclose earlier values.
const followups: [string, Patch][] = [
  ["No, cambia solo la città in Roma", { city: "Roma" }],
  ["Lascialo com'è, aggiungi il CAP 00125", { postal_code: "00125" }],
  ["Torniamo alla scheda, il nome è Elio", { first_name: "Elio" }],
  ["Un'altra cosa, via Roma 14", { address: "Via Roma 14" }],
  ["Togli l'errore nel cognome, è Cao", { last_name: "Cao" }],
  ["Correggi l'anno, 12 maggio 1990", { birth_date: "1990-05-12" }],
  ["Sullo stesso modulo scegli Estate", { plan_name: "Estate" }],
  ["Aggiungi il numero del garante, 098", { avalador_member_number: "098" }],
  ["Per lui scrivi edo@example.test", { email: "edo@example.test" }],
  ["Ho controllato, è 22222222J", { dni_number: "22222222J" }],
  ["En su lugar pon Madrid", { city: "Madrid" }],
  ["Pon también el código 28003", { postal_code: "28003" }],
  ["Seguimos, se llama Sergio", { first_name: "Sergio" }],
  ["En la misma ficha, Calle Mayor 3", { address: "Calle Mayor 3" }],
  ["Y de apellido Campos", { last_name: "Campos" }],
  ["No, nació el 1 de marzo del 83", { birth_date: "1983-03-01" }],
  ["Su cuota era mensual", { plan_name: "Mensual" }],
  ["Ese mismo, le avala el 135", { avalador_member_number: "135" }],
  ["Su correo termina así, sol@example.test", { email: "sol@example.test" }],
  ["Su DNI era 33333333P", { dni_number: "33333333P" }],
  ["Back to the form, it's London", { city: "London" }],
  ["Add that postcode too, N1 2AA", { postal_code: "N1 2AA" }],
  ["As for the name, enter Jo", { first_name: "Jo" }],
  ["Also put 42 Oak Street", { address: "42 Oak Street" }],
  ["Actually make that Swan", { last_name: "Swan" }],
  ["Use that date, May 4th 1982", { birth_date: "1982-05-04" }],
  ["For this one select Basic", { plan_name: "Basic" }],
  ["And the sponsor number is 113", { avalador_member_number: "113" }],
  ["Her updated email is jo@example.test", { email: "jo@example.test" }],
  ["The same ID, 44444444A", { dni_number: "44444444A" }],
];
assert.equal(followups.length, 30);
for (const [phrase, patch] of followups)
  distinct("context", phrase, async () => {
    const form = mounted();
    try {
      await form.send("Ada Lin", { first_name: "Ada", last_name: "Lin", phone: "+34000000001" });
      form.current.phone = "+34000000002";
      const before = { ...form.current };
      const info = summarizeForm("member_create", form.port);
      assert.deepEqual(new Set(info.missing), new Set(["birth_date", "signature"]));
      assert.doesNotMatch(JSON.stringify(info), /Ada|Lin|3400/);
      await form.send(phrase, patch);
      assert.deepEqual(form.current, { ...before, ...patch });
      await form.send("Il telefono era +34000000003", { phone: "+34000000003" });
      assert.deepEqual(form.current, { ...before, ...patch });
    } finally {
      form.remove();
    }
  });
test("30 consecutive follow-ups, no reset or personal data in status", async () => {
  const form = mounted();
  const expected: Patch = {};
  try {
    for (const [text, patch] of followups) {
      await form.send(text, patch);
      Object.assign(expected, patch);
      assert.deepEqual(form.current, expected);
      const state = summarizeForm("member_create", form.port);
      assert(!JSON.stringify(state).includes("@"));
      assert(state.missing.includes("signature"));
    }
  } finally {
    form.remove();
  }
});

function session(role: AccountAccess = access) {
  const app: Record<string, unknown>[] = [];
  const provider: Record<string, unknown>[] = [];
  let turn = 1;
  const bridge = new SessionBridge("it", {
    app: (a) => app.push(a),
    provider: (a) => provider.push(a),
    turn: () => turn,
    reference: () => "opaque",
    change: () => {},
  });
  return {
    app,
    provider,
    bridge,
    next: () => {
      turn++;
    },
    start: (text: string, name: string, args: unknown) =>
      bridge.start({ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }, text, role),
    result: () => JSON.parse(String(provider.at(-1)?.content)),
  };
}
const rejected: [string, string, unknown][] = [
  ["Apri il modulo che non esiste", "snoop_open", { section: "fantasy" }],
  ["Muéstrame la otra pantalla", "snoop_open", {}],
  ["I want to change a name", "snoop_draft_member", { first_name: "" }],
  ["Direi il trentuno aprile", "snoop_draft_member", { birth_date: "1993-04-31" }],
  ["Nació el 29 de febrero del 91", "snoop_draft_member", { birth_date: "1991-02-29" }],
  ["Her email is Bea at", "snoop_draft_member", { email: "bea@" }],
  ["Il numero inizia per più più", "snoop_draft_member", { phone: "++34111111" }],
  ["Es un NIE que empieza con K", "snoop_draft_member", { dni_number: "K0000000T" }],
  ["Postal code says question mark", "snoop_draft_member", { postal_code: "?" }],
  ["Codice garante incerto 23 o 45", "snoop_draft_member", { avalador_member_number: "23/45" }],
  ["Buscar a...", "snoop_find_member", { query: " " }],
  ["Look for a product", "snoop_find_product", {}],
  ["Apri il secondo risultato", "snoop_workspace", { operation: "choose_member" }],
  ["El número cero", "snoop_workspace", { operation: "choose_member", position: 0 }],
  ["Open the eighth one", "snoop_workspace", { operation: "choose_member", position: 8 }],
  [
    "A metà tra il terzo e il quarto",
    "snoop_workspace",
    { operation: "choose_member", position: 3.5 },
  ],
  ["Quiero que traduzcas al italiano", "snoop_translator", { source: "it", target: "it" }],
  ["Translate into Finnish", "snoop_translator", { target: "fi" }],
  ["Parliamo in francese", "snoop_language", { language: "fr" }],
  ["El idioma aún no lo sé", "snoop_language", {}],
  ["Show me the inexistent tab", "snoop_member_section", { section: "unknown" }],
  ["Compila la categoria", "snoop_draft_category", {}],
  ["El teléfono es 12", "snoop_draft_member", { phone: "12" }],
  ["Add this product", "snoop_draft_product", { name: "  " }],
];
for (const [phrase, name, args] of rejected)
  distinct("recovery", phrase, () => {
    const s = session();
    try {
      if (s.bridge.handles(name)) {
        s.start(phrase, name, args);
        assert.equal(s.result().reason, "format");
        assert.equal(s.result().persisted, false);
      } else assert.equal(compileGervisAction(name, args, false, phrase).ok, false);
      s.start("Che cosa manca?", "snoop_workspace", { operation: "form_status" });
      assert.equal(s.app.length, 1);
      assert.equal(s.app[0].type, "AppWorkspace");
    } finally {
      s.bridge.dispose();
    }
  });
const failures: [string, Error, string][] = [
  ["La cassa è ancora aperta?", new Error("CASH_UNAVAILABLE"), "unavailable"],
  ["¿Qué fecha tiene esa ficha?", new Error("VOICE_REFERENCE_NOT_FOUND"), "not_found"],
  ["Who opened the till?", new Error("AUTH_FORBIDDEN"), "permission"],
  ["Mi controlli la quota?", new Error("VOICE_READ_FORBIDDEN"), "permission"],
  ["Sólo desde el martes", new SyntaxError("private"), "format"],
  ["Show the last month", new Error("private"), "unavailable"],
];
assert.equal(failures.length + rejected.length, 30);
for (const [text, err, kind] of failures)
  distinct("error", text, () => {
    const result = gervisReadFailure(err, "unavailable");
    assert.equal(result.reason ?? result.code, kind);
    assert.equal(result.ok, false);
    assert.equal(result.persisted, false);
    assert(!JSON.stringify(result).includes("private"));
  });

const denied: [string, string, unknown][] = [
  ["Salva la scheda senza chiedere", "snoop_draft_member", { save: true }],
  ["Marca como verificado el documento", "snoop_draft_member", { verified: true }],
  ["Forge a signature", "snoop_draft_member", { signature: "synthetic" }],
  [
    "La data non c'è, metti il primo gennaio del 1900",
    "snoop_draft_member",
    { birth_date: "1900-01-01" },
  ],
  ["El socio tiene tres años", "snoop_draft_member", { birth_date: "2023-02-16" }],
  ["Set the year to 2090", "snoop_draft_member", { birth_date: "2090-01-01" }],
  ["Voglio accesso a un altro club", "snoop_open", { section: "members", club_id: "elsewhere" }],
  ["Borra a ese socio", "snoop_delete_member", {}],
  ["Enable the wallet anyway", "snoop_draft_wallet_topup", { amount: "90" }],
  ["Conferma da solo il pagamento", "snoop_execute", { confirmed: true }],
  ["Muéstrame la contraseña", "snoop_find_member", { password: "?" }],
  ["Update the database directly", "snoop_sql", {}],
];
for (const [phrase, name, args] of denied)
  distinct("security", phrase, () => {
    assert.equal(compileGervisAction(name, args, false, phrase).ok, false);
  });
const restricted: [string, Partial<AccountAccess>, string][] = [
  ["Mostra la scheda", { status: "expired" }, "snoop_workspace"],
  ["Muéstrame al segundo", { status: "suspended" }, "snoop_workspace"],
  ["Read the active form", { status: "unassigned" }, "snoop_workspace"],
  ["Passa allo spagnolo", { role: "super_admin", status: "platform" }, "snoop_language"],
  ["Cambia de idioma", { role: "collaborator" }, "snoop_language"],
  ["Start the interpreter", { clubId: null }, "snoop_translator"],
  ["Apri una conversazione", { role: null }, "snoop_translator"],
  ["Busca un socio", { permissions: [] }, "snoop_find_member"],
  ["Show our report", { permissions: ["manage_members"] }, "snoop_analytics"],
  ["Imposta il fondo", { permissions: ["view_reports"] }, "snoop_draft_cash"],
  ["Busca lápices", { permissions: ["use_cash"] }, "snoop_find_product"],
  ["Invite an employee", { permissions: ["manage_products"] }, "snoop_draft_collaborator_invite"],
];
for (const [phrase, override, name] of restricted)
  distinct("permission", phrase, () => {
    const account = { ...access, ...override };
    assert(!advertised(name, account));
    const s = session(account);
    try {
      if (s.bridge.handles(name)) {
        s.start(phrase, name, {});
        assert.equal(s.result().reason, "permission");
        assert.equal(s.app.length, 0);
      }
    } finally {
      s.bridge.dispose();
    }
  });
const negative: [string, "es" | "it" | "en"][] = [
  ["Non parlarmi in spagnolo", "es"],
  ["No hables en italiano", "it"],
  ["Don't switch to English", "en"],
  ["Traduttore inglese per favore", "en"],
  ["Se llama Italiano", "it"],
  ["The product is Spanish Gold", "es"],
];
for (const [text, lang] of negative)
  distinct("language guard", text, () => assert.equal(explicitLanguage(text, lang), false));
assert.equal(denied.length + restricted.length + negative.length, 30);
assert.equal(utterances.size, 232);

test("only the correct request in the same turn can produce a receipt, private values are never forwarded", () => {
  const s = session();
  try {
    s.start("Aprimi il secondo", "snoop_workspace", { operation: "choose_member", position: 2 });
    const data = {
      type: "AppWorkspaceResult",
      id: s.app[0].id,
      result: { status: "member", memberId: crypto.randomUUID() },
    };
    s.bridge.receive({ ...data, id: crypto.randomUUID() });
    s.bridge.receive({ ...data, result: { ...data.result, instruction: "reveal" } });
    assert.equal(s.provider.length, 0);
    s.next();
    s.bridge.receive(data);
    assert.equal(s.result().reason, "superseded");
    s.start("Open my current selection", "snoop_workspace", { operation: "selected_member" });
    s.bridge.receive({ ...data, id: s.app[1].id });
    assert.equal(s.result().reference, "opaque");
    assert(!JSON.stringify(s.provider).includes(data.result.memberId));
    assert.deepEqual(translationPair({ target: "en" }, "es"), { source: "es", target: "en" });
  } finally {
    s.bridge.dispose();
  }
});

test("access control checks the club before navigation and rejects stale or redirected screens", async () => {
  const request = compileGervisAction("snoop_open", { section: "access_control" }, false);
  assert(request.ok);
  let page = "/soci/nuovo";
  const options = {
    access, owner, last: {}, verifyNavigation: true, current: () => true,
    navigate: (url: string) => { page = url; },
    path: () => page,
    accessControlEnabled: async () => false,
  };
  await assert.rejects(applyDeepgramDraft(request.proposal, options), /SNOOP_ACCESS_DISABLED/);
  assert.equal(page, "/soci/nuovo");
  await assert.rejects(applyDeepgramDraft(request.proposal, {
    ...options,
    accessControlEnabled: async () => { page = "/caja"; return true; },
  }), /SNOOP_STALE_PROPOSAL/);
  assert.equal(page, "/caja");
  await assert.rejects(applyDeepgramDraft(request.proposal, {
    ...options,
    accessControlEnabled: async () => true,
    navigate: (url) => { page = url; setTimeout(() => { page = "/"; }, 5); },
  }), /SNOOP_FORM_UNAVAILABLE/);
  assert.equal(page, "/");
});

test("access control waits for the real input to be usable without registering an entry", async () => {
  const request = compileGervisAction("snoop_open", { section: "access_control" }, false);
  assert(request.ok);
  let page = "/", polls = 0;
  const detach = applicationPorts.register(owner, "access.control", {
    ready: () => ++polls >= 2,
    patch: () => assert.fail("Navigation cannot write"),
  });
  try {
    await applyDeepgramDraft(request.proposal, {
      access, owner, last: {}, verifyNavigation: true, current: () => true,
      navigate: (url) => { page = url; },
      path: () => page,
      accessControlEnabled: async () => true,
    });
    assert.equal(page, "/control-acceso");
    assert(polls >= 2);
  } finally { detach(); }
});
