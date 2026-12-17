import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { separationDatabase, uid } from "./helpers/separation-db.mjs";
import { reserveCost, settleCost, readMode } from "../src/lib/adaptive/budget.server.ts";

const clubId = uid(501),
  other = uid(502),
  userId = uid(1);
const month = "date_trunc('month',now() AT TIME ZONE 'UTC')::date";
const migration = "supabase/migrations/20261217090000_adaptive_budget.sql";
const quote = (n, maximum = 100, extra = {}) => ({
  userId,
  clubId,
  requestId: uid(n),
  kind: "stt",
  restricted: false,
  maximum,
  ...extra,
});
const denied = { mode: "local", allowed: false };

// Real PostgreSQL functions in PGlite. Only the transport and auth identities are simulated.
async function fixture(t) {
  const db = await separationDatabase();
  t.after(() => db.close());
  await db.exec(
    await readFile("supabase/migrations/20261106150000_platform_club_separation.sql", "utf8"),
  );
  await db.exec(`
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
      ('${uid(1)}','a@example.test',now()),('${uid(2)}','b@example.test',now()),('${uid(3)}','c@example.test',now());
    INSERT INTO public.clubs(id,name,slug) VALUES
      ('${clubId}','Synthetic A','budget-test-a'),('${other}','Synthetic B','budget-test-b');
    INSERT INTO public.user_roles(user_id,role,club_id,permissions) VALUES
      ('${uid(1)}','admin','${clubId}','{}'),('${uid(2)}','admin','${other}','{}'),
      ('${uid(3)}','collaborator','${clubId}','{manage_members}');
  `);
  await db.exec(await readFile(migration, "utf8"));
  function client(role = "service_role", claim = role) {
    return {
      rpc(name, args) {
        return db.transaction(async (tx) => {
          await tx.exec("SET LOCAL ROLE " + role);
          await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", [claim]);
          const params = Object.keys(args)
            .map((key, i) => key + "=>$" + (i + 1))
            .join(",");
          const result = await tx.query(
            "SELECT public." + name + "(" + params + ") AS value",
            Object.values(args),
          );
          return { data: result.rows[0].value, error: null };
        });
      },
    };
  }
  return { db, server: client(), client };
}
const configure = `INSERT INTO public.snoop_ai_month(club_id,month,enabled,expires_at,price_revision,fixed_microeur)
  VALUES ('${clubId}',${month},true,(${month}+interval '1 month') AT TIME ZONE 'UTC','synthetic',1799900),
         ('${other}',${month},true,(${month}+interval '1 month') AT TIME ZONE 'UTC','synthetic',100)`;

test("metering defaults to local, validates request and response, and never retries a lost reply", async () => {
  let calls = 0;
  const unavailable = {
    rpc() {
      calls++;
      throw Error("offline");
    },
  };
  for (const q of [
    quote(1, 0),
    quote(1, 1.5),
    quote(1, 3000001),
    quote(1, 1, { kind: "unpriced" }),
    quote(1, 1, { requestId: "" }),
    quote(1, NaN),
  ]) {
    assert.deepEqual(await reserveCost(q, unavailable), denied);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await reserveCost(quote(1), unavailable), denied);
  assert.equal(calls, 1);
  assert.equal(await readMode(clubId, unavailable), "local");
  for (const data of [
    { allowed: true, mode: "F" },
    { allowed: true, mode: "F", requestId: uid(1), maximum: 1 },
    { allowed: true, mode: "S", requestId: uid(1), maximum: 100 },
  ]) {
    assert.deepEqual(
      await reserveCost(quote(1, 100, { restricted: true }), {
        rpc: () => ({ data, error: null }),
      }),
      denied,
    );
  }
  assert.equal(
    await settleCost(
      { clubId, requestId: uid(1), actual: 10, usage: { transcript: "private" } },
      unavailable,
    ),
    false,
  );
  assert.equal(calls, 2);
});
test("club ledger shares reservations, keeps unknown holds, and blocks duplicated provider executions", async (t) => {
  const { db, server, client } = await fixture(t);
  const exposure = async () =>
    (await db.query("SELECT exposure FROM public.snoop_ai_month WHERE club_id=$1", [clubId]))
      .rows[0].exposure;
  const settle = (actual, usage = { billedMs: 10000 }, c = clubId) =>
    settleCost({ clubId: c, requestId: uid(100), actual, usage }, server);
  assert.equal(await readMode(clubId, server), "local");
  assert.deepEqual(await reserveCost(quote(100), server), denied);
  await db.exec(configure);
  assert.equal(await readMode(clubId, server), "F");
  for (const actor of [
    client("authenticated"),
    client("anon"),
    client("service_role", "authenticated"),
  ]) {
    await assert.rejects(
      actor.rpc("snoop_ai_mode", { p_club: clubId }),
      /permission denied|access denied/,
    );
    assert.deepEqual(await reserveCost(quote(100), actor), denied);
  }
  for (const role of ["authenticated", "anon", "service_role"]) {
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE " + role);
        await tx.query("UPDATE public.snoop_ai_month SET exposure=0");
      }),
      /permission denied/,
    );
  }
  assert.deepEqual(await reserveCost(quote(100, 100, { userId: uid(2) }), server), denied);
  assert.deepEqual(await reserveCost(quote(100, 100, { kind: "terra" }), server), {
    mode: "S",
    allowed: false,
  });
  assert.deepEqual(await reserveCost(quote(100, 100, { restricted: true }), server), {
    mode: "S",
    allowed: false,
  });
  assert.equal(await exposure(), 0);
  assert.deepEqual(await reserveCost(quote(100), server), { mode: "S", allowed: true });
  assert.equal(await readMode(clubId, server), "S");
  assert.deepEqual(await reserveCost(quote(100), server), denied);
  assert.deepEqual(
    await reserveCost(quote(100, 10, { userId: uid(2), clubId: other }), server),
    denied,
  );
  assert.equal(await settle(0, {}, other), false);
  assert.equal(await settle(null), true);
  assert.equal(await settle(null), true);
  assert.equal(await exposure(), 100);
  assert.equal(
    await server
      .rpc("snoop_ai_settle", {
        p_club: clubId,
        p_id: uid(100),
        p_actual: 0,
        p_usage: { query: "foo" },
      })
      .then((r) => r.data),
    false,
  );
  assert.equal(await exposure(), 100);
  assert.equal(await settle(20), true);
  assert.equal(await settle(20), true);
  assert.equal(await settle(21), false);
  assert.equal(await settle(20, { billedMs: 1 }), false);
  assert.equal(await exposure(), 20);
  assert.equal(await readMode(clubId, server), "F");
  assert.deepEqual(await reserveCost(quote(101, 300080, { userId: uid(3) }), server), {
    mode: "S",
    allowed: true,
  });
  assert.deepEqual(await reserveCost(quote(102, 1), server), denied);
  assert.equal(await readMode(clubId, server), "local");
  assert.equal(await readMode(other, server), "F");
  await assert.rejects(
    db.exec("UPDATE public.snoop_ai_month SET paid_limit=3000001"),
    /check constraint/,
  );
  await db.exec("UPDATE public.snoop_ai_month SET paid_limit=3000000");
  assert.deepEqual(await reserveCost(quote(103, 900000), server), { mode: "S", allowed: true });
  assert.deepEqual(await reserveCost(quote(104, 1), server), denied);
  assert.equal(await exposure(), 1200100);
  const snapshot = await db.query("SELECT count(*)::int AS n FROM public.snoop_ai_charge");
  await db.exec(await readFile("docs/sql/SNOOP_ADAPTIVE_BUDGET_DISABLE.sql", "utf8"));
  assert.equal(await readMode(other, server), "local");
  assert.equal(
    await settleCost({ clubId, requestId: uid(103), actual: 10, usage: {} }, server),
    true,
  );
  assert.equal(await exposure(), 300110);
  assert.deepEqual(
    (await db.query("SELECT count(*)::int AS n FROM public.snoop_ai_charge")).rows,
    snapshot.rows,
  );
});
test("inactive subscription, stale month, missing configuration or tariff overrun fails closed", async (t) => {
  const { db, server } = await fixture(t);
  await db.exec(configure);
  await db.exec("UPDATE public.clubs SET subscription_expires_at=now()-interval '1 day'");
  assert.deepEqual(await reserveCost(quote(90), server), denied);
  await db.exec("UPDATE public.clubs SET subscription_expires_at=NULL");
  await db.exec(
    `UPDATE public.snoop_ai_month SET expires_at=${month} AT TIME ZONE 'UTC'+interval '1 second'`,
  );
  assert.deepEqual(await reserveCost(quote(90), server), denied);
  await db.exec(
    `UPDATE public.snoop_ai_month SET expires_at=(${month}+interval '1 month') AT TIME ZONE 'UTC'`,
  );
  assert.equal((await reserveCost(quote(90, 1), server)).allowed, true);
  assert.equal(
    await settleCost({ clubId, requestId: uid(90), actual: 2, usage: { requests: 1 } }, server),
    false,
  );
  assert.equal(await readMode(clubId, server), "local");
  assert.deepEqual(await reserveCost(quote(91, 1), server), denied);
  assert.equal(await readMode(other, server), "F");
});
test("adaptive turn with simulated provider timeout cannot spend twice or escape mode S", async (t) => {
  const { beginTurn } = await import("../src/lib/adaptive/charge.server.ts");
  const { db, server } = await fixture(t);
  await db.exec(configure);
  const start = () => beginTurn(server, { clubId, userId }, uid(306), "F", { turn: 25, web: 5 });
  const turn = await start();
  assert.equal(turn.mode, "F");
  await assert.rejects(start(), /AI_LOCAL/);
  let attempts = 0;
  const provider = async () => {
    attempts++;
    throw Error("offline");
  };
  await assert.rejects(
    turn.charge({ kind: "stt", maximum: 75, restricted: false }, provider),
    /offline/,
  );
  assert.equal(turn.mode, "S");
  await assert.rejects(
    turn.charge({ kind: "terra", maximum: 1, restricted: true }, provider),
    /AI_SAVING/,
  );
  await assert.rejects(turn.web(provider), /AI_SAVING/);
  await assert.rejects(
    turn.charge({ kind: "luna", maximum: 300001, restricted: false }, provider),
    /AI_LOCAL/,
  );
  assert.equal(attempts, 1);
  assert.equal(
    await turn.charge({ kind: "luna", maximum: 10, restricted: false }, async () => ({
      value: "usable",
      actual: 3,
      usage: { inputTokens: 9, outputTokens: 1, requests: 1 },
    })),
    "usable",
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT kind,maximum,actual::int,state FROM public.snoop_ai_charge ORDER BY kind",
      )
    ).rows,
    [
      { kind: "luna", maximum: 10, actual: 3, state: "settled" },
      { kind: "stt", maximum: 75, actual: null, state: "unknown" },
      { kind: "worker", maximum: 25, actual: 25, state: "settled" },
    ],
  );
  assert.equal(
    (await db.query("SELECT exposure FROM public.snoop_ai_month WHERE club_id=$1", [clubId]))
      .rows[0].exposure,
    103,
  );
});
