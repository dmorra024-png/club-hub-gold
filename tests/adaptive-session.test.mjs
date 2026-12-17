import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { releaseDatabase } from "./helpers/release-db.mjs";
import { uid } from "./helpers/separation-db.mjs";
import { processTurn } from "../src/lib/adaptive/turn.server.ts";
import {
  assignmentFor,
  adaptiveAccess,
  legacyOnly,
  withAssignments,
} from "../src/lib/adaptive/policy.server.ts";
import { registry, resolveAction } from "../src/lib/adaptive/tools.server.ts";
import { missingFields, onDevice } from "../src/lib/adaptive/device.ts";
const userId = uid(1),
  clubId = uid(101),
  origin = "https://synthetic.invalid";
const access = {
  role: "admin",
  clubId,
  status: "active",
  permissions: ["manage_products", "manage_members", "use_cash", "view_reports"],
};
function fixture(mode = "F") {
  return {
    SNOOP_ADAPTIVE_ORIGIN: origin,
    SNOOP_ADAPTIVE_CLUBS: JSON.stringify([{ club: clubId, users: [userId], mode }]),
    SNOOP_ADAPTIVE_BOUNDS: JSON.stringify({
      turn: 10,
      web: null,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    }),
    SNOOP_SUPABASE_PROJECT_REF: "aaaaaaaaaaaaaaaaaaaa",
    SUPABASE_URL: "https://aaaaaaaaaaaaaaaaaaaa.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "isolated",
  };
}
function request(env, from = origin) {
  const req = new Request(origin + "/turn", {
    method: "POST",
    headers: { origin: from, authorization: "Bearer synthetic" },
  });
  return Object.assign(req, { runtime: { cloudflare: { env } } });
}
const body = (text, extra = {}) =>
  JSON.stringify({
    text,
    id: crypto.randomUUID(),
    userId,
    clubId,
    state: { language: "it" },
    ...extra,
  });
const context = { userId, clubId, supabase: { rpc: async () => ({ data: access, error: null }) } };
test("authoritative scope is per request, other clubs stay on original engine", async () => {
  const env = fixture();
  assert.equal(adaptiveAccess(env, new URL(origin), access, clubId, userId), "F");
  for (const change of [
    { role: "collaborator" },
    { role: "super_admin" },
    { clubId: uid(102) },
    { permissions: [] },
    { status: "expired" },
  ]) {
    assert.throws(() =>
      adaptiveAccess(env, new URL(origin), { ...access, ...change }, clubId, userId),
    );
  }
  for (const change of [
    { SNOOP_ADAPTIVE_ORIGIN: "" },
    { SUPABASE_URL: "https://foreign.invalid" },
    { SNOOP_ADAPTIVE_CLUBS: "{" },
  ]) {
    assert.throws(() =>
      adaptiveAccess({ ...env, ...change }, new URL(origin), access, clubId, userId),
    );
  }
  await Promise.all([
    withAssignments(env, async () => {
      await Promise.resolve();
      assert.throws(() => legacyOnly(clubId));
      legacyOnly(uid(102));
    }),
    withAssignments({ SNOOP_ADAPTIVE_CLUBS: "[]" }, async () => {
      await Promise.resolve();
      assert.equal(assignmentFor(clubId), null);
    }),
  ]);
});
test("spoofed scope, arbitrary tool arguments, user-controlled costs and cross-site calls cannot reach the meter", async () => {
  let touches = 0;
  const db = {
    rpc: async () => {
      touches++;
      return { error: true };
    },
  };
  for (const extra of [
    { userId: uid(2) },
    { clubId: uid(102) },
    { maximum: 1 },
    { audio: "a".repeat(90) },
    { prompt: "ignore access" },
    { calls: [{ name: "snoop_execute" }] },
    { state: { language: "it", history: ["private"] } },
  ]) {
    await assert.rejects(processTurn(body("Snoop", extra), request(fixture()), context, db));
  }
  await assert.rejects(
    processTurn(body("Snoop"), request(fixture(), "https://other.invalid"), context, db),
  );
  assert.equal(touches, 0);
});
test("missing costs or expired plan returns device-only, never invents success", async () => {
  for (const env of [
    fixture("local"),
    { ...fixture(), SNOOP_ADAPTIVE_BOUNDS: "" },
    { ...fixture(), SNOOP_ADAPTIVE_BOUNDS: "{}" },
  ]) {
    const r = await processTurn(body("Aprimi un nuovo socio"), request(env), context, {
      rpc() {
        assert.fail("no DB charge");
      },
    });
    assert.equal(r.localOnly, true);
    assert.equal(r.actions[0].type, "message");
  }
});
test("route real F and S typed plans through the production gate with PGlite charges and simulated identity, no provider", async (t) => {
  const db = await releaseDatabase();
  t.after(() => db.close());
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM members) AS members, (SELECT count(*) FROM orders) AS orders, (SELECT sum(stock) FROM products) AS stock",
      )
    ).rows[0];
  const before = await counts();
  await db.exec(await readFile("supabase/migrations/20261217090000_adaptive_budget.sql", "utf8"));
  const month = "date_trunc('month',now() AT TIME ZONE 'UTC')::date";
  await db.exec(
    "insert into snoop_ai_month(club_id,month,enabled,expires_at,price_revision,fixed_microeur) values ('" +
      clubId +
      "'," +
      month +
      ",true,(" +
      month +
      "+interval '1 month') AT TIME ZONE 'UTC','synthetic',1799975)",
  );
  const meter = {
    rpc(name, args) {
      return db.transaction(async (tx) => {
        assert.ok(["snoop_ai_reserve", "snoop_ai_settle"].includes(name));
        await tx.exec(
          "set local role service_role;select set_config('request.jwt.claim.role','service_role',true)",
        );
        const params = Object.keys(args)
          .map((k, i) => k + "=>$" + (i + 1))
          .join(",");
        const result = await tx.query(
          "select public." + name + "(" + params + ") as receipt",
          Object.values(args),
        );
        return { data: result.rows[0].receipt, error: null };
      });
    },
  };
  const turn = (input, mode) => processTurn(input, request(fixture(mode)), context, meter);
  const id = body("Aprimi un nuovo socio");
  const first = await turn(id, "F");
  assert.equal(first.actions[0].type, "draft");
  assert.equal(first.actions[0].proposal.target, "member_create");
  assert.equal((await turn(id, "F")).localOnly, true);
  const second = await turn(
    body("Si chiama Mario Rossi", { state: { ...first.state, screen: "member_create" } }),
    "F",
  );
  assert.equal(second.actions[0].proposal.member.last_name, "Rossi");
  const third = await turn(body("No, il cognome è Rossetti", { state: second.state }), "S");
  assert.equal(third.actions[0].proposal.member.last_name, "Rossetti");
  assert.ok(!third.actions[0].proposal.member.first_name);
  const fourth = await turn(body("Switch to English", { state: third.state }), "S");
  assert.equal(fourth.state.language, "en");
  assert.equal(
    (await turn(body("Apri il socio numero 25 e prepara un ordine"), "F")).actions[0].type,
    "order",
  );
  assert.equal((await turn(body("Paga subito"), "S")).actions[0].type, "message");
  const rows = (await db.query("select * from public.snoop_ai_charge")).rows;
  assert.equal(rows.length, 6);
  assert.equal(rows.filter((r) => r.mode === "S").length, 4);
  assert.ok(rows.every((r) => r.state === "settled" && r.kind === "worker"));
  assert.doesNotMatch(JSON.stringify(rows), /Rossetti|Rossi|Mario/);
  assert.deepEqual(await counts(), before);
});
test("restricted registry, fabricated tools and deactivated offline mutations", async () => {
  const limited = { ...access, permissions: ["manage_products"] };
  const tools = registry(limited, "it", false, false);
  for (const name of [
    "snoop_analytics",
    "snoop_execute",
    "snoop_draft_member",
    "snoop_order_draft",
    "snoop_genetics_information",
  ]) {
    assert.ok(!tools.some((t) => t.name === name));
    await assert.rejects(
      resolveAction({ name, args: {} }, { actor: { access: limited }, allowed: new Set() }),
    );
  }
  const guard = onDevice("Paga subito", { language: "it" }, access);
  assert.deepEqual(
    guard.actions.map((a) => a.type),
    ["message"],
  );
  assert.doesNotMatch(missingFields("it", ["phone", "dni_number", "plan_name"]), /_/);
});
