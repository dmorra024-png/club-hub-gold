// Private UI rehearsal only. No Supabase connection, outbound providers, uploads or credentials.
// The only database is an in-memory PostgreSQL instance populated with synthetic records.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, createReadStream, statSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { uid } from "../tests/helpers/separation-db.mjs";
import { releaseDatabase } from "../tests/helpers/release-db.mjs";
import { cashBrowserFixture } from "./lib/cash-browser-fixture.mjs";
import { clubDayRange } from "../src/lib/cash-summary.ts";

// Only the explicitly configured personal HTTPS origin can ask for a microphone.
// The visitor app, API, server credentials, camera and the public copy remain isolated.
const audioOrigin=process.env.SNOOP_PREVIEW_AUDIO_ORIGIN||"";
if(audioOrigin && (new URL(audioOrigin).protocol!=="https:" || new URL(audioOrigin).origin!==audioOrigin))
 throw Error("Use one HTTPS origin without a path for the local audio check");
const output = resolve(".sandbox/preview/.output");
const assets = output + "/public/assets/";
if (
  !readdirSync(assets).some(
    (f) => f.endsWith(".js") && readFileSync(assets + f, "utf8").includes("/__snoop_preview"),
  )
)
  throw Error("Run node scripts/build-isolated-preview.mjs first.");
const functions = new Map();
for (const file of readdirSync(output + "/server/_ssr").filter((f) => f.endsWith(".mjs"))) {
  const code = readFileSync(output + "/server/_ssr/" + file, "utf8");
  for (const m of code.matchAll(/id:\s*["']([a-f0-9]{64})["'],\s*name:\s*["'](\w+)["']/g))
    functions.set(m[1], m[2]);
}
const db = await releaseDatabase();
const club = uid(101),
  actor = uid(1);
const user = {
  id: actor,
  email: "demo@example.test",
  app_metadata: { provider: "email" },
  user_metadata: { full_name: "Marina Soler" },
  aud: "authenticated",
  role: "authenticated",
  created_at: new Date().toISOString(),
};
const encoded = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    user,
    expires_at: exp,
    expires_in: 3600,
    token_type: "bearer",
    refresh_token: "demo",
    access_token:
      encoded({ alg: "HS256", typ: "JWT" }) +
      "." +
      encoded({ sub: actor, exp, aud: "authenticated", role: "authenticated" }) +
      ".synthetic",
  };
}
const authSql = (sql, params = []) =>
  db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
    return (await tx.query(sql, params)).rows;
  });
const rpc = async (sql, params) => (await authSql("select " + sql + " as x", params))[0].x;
const started = Date.now();
const at = (minutes) => new Date(started - 60000 * minutes).toISOString();
await db.query("update clubs set name='Club Demo', city='Barcelona',slug='club-demo' where id=$1", [
  club,
]);
await db.query("update profiles set full_name=$1 where id=$2", [
  user.user_metadata.full_name,
  actor,
]);
await db.query(
  "insert into membership_plans(id,club_id,name,price_cents,duration_days) values($1,$2,'Anual',4500,365),($3,$2,'Mensual',1200,30)",
  [uid(405), club, uid(406)],
);
await db.query(
  "update members set first_name='Elena',last_name='Martín',city='Barcelona',email='elena@example.test',dni_photo_path=null,signature_path=null,contract_signed_at=null,plan_id=$2,created_at=$3 where id=$1",
  [uid(501), uid(405), at(17)],
);
for (const [i, [name, last, city]] of [
  ["Pablo", "Soto", "Madrid"],
  ["Sofía", "Ortega", "Sevilla"],
  ["Leo", "Vidal", "Barcelona"],
  ["Emma", "Romero", "Girona"],
  ["Alex", "Vega", "Valencia"],
  ["Luca", "Rossi", "Ibiza"],
].entries()) {
  await db.query(
    "insert into members(id,club_id,first_name,last_name,city,birth_date,dni_number,expires_at,created_at,plan_id) values($1,$2,$3,$4,$5,'1993-03-16',$6,current_date+$7::int,$8,$9)",
    [
      uid(510 + i),
      club,
      name,
      last,
      city,
      "DEMO" + (100 + i),
      [3, 100, 8, 90, -19, 135][i],
      at(70 + i * 90),
      uid(405),
    ],
  );
}
await db.query(
  "update product_categories set name=case when unit_type='gr' then 'Infusiones' else 'Accesorios' end where club_id=$1",
  [club],
);
await db.query(
  "update products set name=case when name='Té' then 'Té de jazmín' else 'Vaso térmico' end where club_id=$1",
  [club],
);
await db.query(
  "insert into club_member_field_config(club_id,field_key,visible,required) values($1,'dni_photo',false,false),($1,'signature',false,false)",
  [club],
);
await rpc("snoop_transfer_stock($1,3.75,'dispensario','almacen',$2)", [uid(301), uid(901)]);
const { start } = clubDayRange();
const ago = (fraction) =>
  new Date(Date.parse(start) + (started - Date.parse(start)) * fraction).toISOString();
for (const [i, amount] of [4500, 1200, 4500, 4500, 1200, 4500, 4500, 1200].entries()) {
  await db.query(
    "insert into membership_receipts(club_id,member_id,member_number,member_name,recorded_by,operator_name,amount_cents,payment_method,description,request_id,recorded_at) values($1,$2,'0000001','Elena Martín',$3,'Marina Soler',$4,'card','Cuota demo',$5,$6)",
    [
      club,
      uid(501),
      actor,
      amount,
      uid(600 + i),
      ago([0.08, 0.14, 0.31, 0.38, 0.44, 0.55, 0.72, 0.9][i]),
    ],
  );
}
await rpc("create_order_with_items_and_payment($1,null,$2,'cash',$3)", [
  uid(501),
  JSON.stringify([
    {
      product_id: uid(301),
      product_name: "Té de jazmín",
      unit_type: "gr",
      quantity: 1.25,
      merma: 0.025,
      unit_price_cents: 1200,
      line_total_cents: 1500,
    },
  ]),
  uid(609),
]);
const allowedTables = new Set(
  "clubs profiles members membership_plans club_member_field_config product_categories products snoop_stock_locations snoop_stock_transfers orders order_items stock_movements check_ins cash_sessions membership_receipts member_discounts member_discount_assignments snoop_purchases snoop_expenses snoop_suppliers user_roles".split(
    " ",
  ),
);
const callMap = {
  snoop_create_product_located: ["p_values", "p_destination", "p_request_id"],
  snoop_transfer_stock: ["p_product_id", "p_quantity", "p_from", "p_to", "p_request_id"],
  adjust_administrative_stock: ["p_id", "p_delta", "p_expected", "p_notes"],
  save_administrative_product_checked: ["p_id", "p_values", "p_expected"],
  snoop_access_context: [],
  current_club_id: [],
  snoop_access_totals: [],
  snoop_inventory_cost_report: ["p_day"],
  snoop_product_economics_report: ["p_day"],
  snoop_voice_find_members: ["p_query", "p_club", "p_limit"],
  snoop_member_import: ["p_action", "p_club", "p_request", "p_rows"],
  snoop_register_member_with_avalador: [
    "p_member",
    "p_plan_id",
    "p_method",
    "p_request",
    "p_confirmed_cents",
  ],
  snoop_record_access: ["p_member", "p_request", "p_document"],
  confirm_membership_with_receipt: [
    "p_member",
    "p_plan_id",
    "p_method",
    "p_request",
    "p_renew",
    "p_expected",
    "p_confirmed_cents",
  ],
  create_order_with_items_and_payment: [
    "_member_id",
    "_notes",
    "_items",
    "_payment_method",
    "_request_id",
  ],
};
const serverReads = {
  listClubs: async () => authSql("select * from clubs"),
  listCollaborators: async () => [],
  getClubAccessControl: async () => ({ enabled: true }),
  getClubMermaSettings: async () => ({ maxMermaPerGram: 0.05 }),
  walletMemberStatus: async () => ({
    enabled: false,
    clubEnabled: false,
    balanceCents: null,
    cashSessionId: null,
  }),
  getClubWalletSettings: async () => ({
    configured: true,
    clubEnabled: false,
    operationsReady: false,
  }),
  getRecentWalletTopups: async () => [],
  getCashReport: async () => ({
    ...cashBrowserFixture({
      userId: actor,
      fees: await authSql("select * from membership_receipts"),
      orders: await authSql("select * from orders"),
      profiles: [{ id: actor, full_name: "Marina Soler" }],
    }),
    auditRecords: [],
    refunds: [],
  }),
  getMemberOrderHistory: async () => ({ rows: [], hasMore: false }),
  demoStatus: async () => ({ available: false }),
  deepgramPilotStatus: async () => process.env.SNOOP_PREVIEW_ADAPTIVE === "local"
    ? { enabled: true, unavailable: false, engine: "adaptive", mode: "local", glossary: false, reason: "ready" }
    : ({ enabled: false, unavailable:true, reason:audioOrigin ? "audio_check" : "isolated" }),
};
async function read(req, url, reply) {
  const table = url.pathname.split("/").at(-1);
  const params = url.searchParams;
  if (url.pathname.includes("/auth/v1/")) {
    if (table === "user" && req.method === "GET") return reply(user);
    if (table === "token" && params.get("grant_type") === "refresh_token") return reply(session());
    if (table === "logout") return reply({});
    return reply({ message: "La vista previa no gestiona credenciales." }, 403);
  }
  if (url.pathname.includes("/rpc/")) {
    if (!Object.hasOwn(callMap, table))
      return reply({ message: "Operación no disponible en la vista previa." }, 403);
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1_000_000) return reply({}, 413);
    }
    const data = body ? JSON.parse(body) : {};
    if (table === "snoop_access_context" && process.env.SNOOP_PREVIEW_ROLES === "true") {
      const route = new URL(req.headers.referer ?? "http://localhost").pathname;
      if (route === "/snoop-admin") return reply({ status: "platform", role: "super_admin" });
      if (route === "/club-status")
        return reply({ status: "suspended", role: "admin", clubId: club });
    }
    const args = callMap[table].map((k) =>
      typeof data[k] === "object" && data[k] !== null ? JSON.stringify(data[k]) : (data[k] ?? null),
    );
    return reply(await rpc(table + "(" + args.map((_, i) => "$" + (i + 1)).join(",") + ")", args));
  }
  if (!["GET", "HEAD"].includes(req.method))
    return reply({ message: "Edición desactivada en la vista previa." }, 403);
  let rows = allowedTables.has(table) ? await authSql("select * from public." + table) : [];
  if (table === "check_ins") {
    const members = await authSql("select id,first_name,last_name,member_number from members");
    rows = rows.map((r) => ({ ...r, members: members.find((m) => m.id === r.member_id) }));
  }
  if (table === "members") {
    for (const row of rows)
      for (const key of ["birth_date", "joined_at", "expires_at"]) {
        if (row[key] instanceof Date) row[key] = row[key].toISOString().slice(0, 10);
      }
    const plans = await authSql("select * from membership_plans");
    rows = rows.map((r) => ({ ...r, plan: plans.find((p) => p.id === r.plan_id) }));
  }
  for (const [key, value] of params) {
    if (value.startsWith("eq.")) rows = rows.filter((r) => String(r[key]) === value.slice(3));
    if (value.startsWith("gte."))
      rows = rows.filter((r) => new Date(r[key]) >= new Date(value.slice(4)));
    if (value.startsWith("lt."))
      rows = rows.filter((r) => new Date(r[key]) < new Date(value.slice(3)));
  }
  const order = params.get("order")?.split(",")[0].split(".");
  if (order)
    rows.sort(
      (a, b) =>
        (order[1] === "desc" ? -1 : 1) * String(a[order[0]]).localeCompare(String(b[order[0]])),
    );
  const count = rows.length,
    from = Number(params.get("offset") ?? 0);
  rows = rows.slice(from, from + Number(params.get("limit") ?? 500));
  return reply(req.headers.accept?.includes("vnd.pgrst.object") ? (rows[0] ?? null) : rows, 200, {
    "content-range": (rows.length ? from + "-" + (from + rows.length - 1) : "*") + "/" + count,
  });
}
const upstream = "http://127.0.0.1:3025";
const nitro = spawn(process.execPath, [output + "/server/index.mjs"], {
  cwd: output,
  stdio: "inherit",
  env: {
    PATH: process.env.PATH,
    NITRO_HOST: "127.0.0.1",
    NITRO_PORT: "3025",
    SUPABASE_URL: upstream + "/__snoop_preview",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_isolated_synthetic",
  },
});
nitro.on("exit", () => process.exit(1));
process.on("exit", () => nitro.kill());
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(0));
for (let attempt = 0; attempt < 30; attempt++) {
  try {
    if ((await fetch(upstream + "/auth")).ok) break;
  } catch {}
  await delay(200);
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const reply = (payload, status = 200, headers = {}) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...headers,
    });
    res.end(JSON.stringify(payload));
  };
  try {
    // The verified optional weights are copied after Nitro has indexed its assets.
    // Only the seven build-verified files are routable, never an arbitrary path.
    if (url.pathname.startsWith("/local-speech/")) {
      if (!audioOrigin || process.env.SNOOP_PREVIEW_ADAPTIVE !== "local" || req.method !== "GET" ||
          !/^\/local-speech\/(?:(?:config|generation_config|preprocessor_config|tokenizer|tokenizer_config)\.json|onnx\/(?:encoder_model|decoder_model_merged)_quantized\.onnx)$/.test(url.pathname))
        return reply({}, 404);
      const file = output + "/public" + url.pathname;
      const bytes = statSync(file).size;
      res.writeHead(200, {
        "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream",
        "x-content-type-options": "nosniff",
        "content-length": bytes,
        "cache-control": "private,no-store",
        "cross-origin-resource-policy": "same-origin",
      });
      const stream = createReadStream(file);
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      return stream.pipe(res);
    }
    if (url.pathname === "/socio-demo" && req.method === "GET") {
      const html = readFileSync(resolve(output, "../socio-demo.html"));
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; img-src data: blob:",
        "cache-control": "private,no-store",
        "permissions-policy": "microphone=(), camera=()",
      });
      return res.end(html);
    }
    if (url.pathname.startsWith("/__snoop_preview/")) return await read(req, url, reply);
    if (url.pathname.includes("_serverFn")) {
      const name = functions.get(url.pathname.split("/").pop());
      const result = Object.hasOwn(serverReads, name) ? await serverReads[name]() : null;
      if (!result && !/Status$|^getAdministrativeAiStatus$/.test(name ?? ""))
        return reply({ message: "Función desactivada en la vista previa." }, 403);
      return reply({
        result: result ?? { available: false, documents: false, browserSpeech: false },
        context: {},
      });
    }
    if (req.method !== "GET" || url.pathname.startsWith("/api/") || url.pathname === "/sw.js")
      return reply({}, 404);
    const response = await fetch(upstream + url.pathname + url.search, { redirect: "manual" });
    if (response.status >= 300 && response.status < 400 && response.headers.has("location")) {
      const location = new URL(response.headers.get("location"), upstream);
      if (location.origin !== upstream || location.pathname.startsWith("//")) return reply({}, 400);
      res.writeHead(response.status, {
        location: location.pathname + location.search + location.hash,
      });
      return res.end();
    }
    const type = response.headers.get("content-type") || "application/octet-stream";
    const html = type.includes("text/html");
    res.writeHead(response.status, {
      "content-security-policy":
        (audioOrigin && url.pathname==="/translator-engine.worker.js"
          ? "connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co;"
          : "connect-src 'self';") + " form-action 'self'; object-src 'none'; base-uri 'self'; img-src 'self' data: blob:",
      "content-type": type,
      "cache-control": html ? "no-store" : "private, max-age=60",
      "referrer-policy": "same-origin",
      "permissions-policy": audioOrigin ? `microphone=("${audioOrigin}"), camera=()` : "microphone=(), camera=()",
    });
    if (!html) return res.end(Buffer.from(await response.arrayBuffer()));
    const anonymous = ["/auth", "/club-demo", "/reset-password", "/unsubscribe"].includes(
      url.pathname,
    );
    const bootstrap = `<script>const demoKey="sb-"+location.hostname.split(".")[0]+"-auth-token";localStorage.${anonymous ? "removeItem(demoKey)" : "setItem(demoKey,JSON.stringify(" + JSON.stringify(session()) + "))"};</script>`;
    res.end((await response.text()).replace("<head>", "<head>" + bootstrap));
  } catch (e) {
    if (!res.headersSent)
      reply(
        {
          code: e.code ?? "PREVIEW",
          message: "No se pudo completar la operación de demostración.",
        },
        400,
      );
    else res.end();
    console.error(url.pathname, e.code ?? e.name);
  }
});
server.listen(3000, "0.0.0.0", () =>
  console.log("SNOOP Demo · synthetic records only · port 3000"),
);
