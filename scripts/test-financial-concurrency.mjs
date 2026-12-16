import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { releaseSchemaFiles } from "../tests/helpers/release-db.mjs";
import { accountingSeedSql, gramLine } from "../tests/helpers/accounting-db.mjs";
import {
  separationBootstrapSql,
  separationInitializationSql,
  uid,
} from "../tests/helpers/separation-db.mjs";
const image = "postgres:17-alpine",
  name = `snoop-accounting-synthetic-${randomUUID().slice(0, 8)}`;
// Never follow a saved context or inherited endpoint to a different daemon.
const env = { ...process.env };
for (const key of [
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_TLS",
  "DOCKER_TLS_VERIFY",
  "DOCKER_CERT_PATH",
])
  delete env[key];
function docker(args, input = "", onData) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const done = new Promise((resolve, reject) => {
    let out = "",
      err = "";
    child.stdout.on("data", (d) => {
      out += d;
      onData?.(String(d));
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(out)
        : reject(new Error(`Docker test command failed (${code}): ${err.slice(-1500)}`)),
    );
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  return done;
}
let container;
try {
  await docker(["version", "--format", "{{.Server.Version}}"]);
  container = (
    await docker([
      "run",
      "--detach",
      "--rm",
      "--name",
      name,
      "--network",
      "none",
      "-e",
      "POSTGRES_HOST_AUTH_METHOD=trust",
      "-e",
      "POSTGRES_DB=snoop_fixture",
      image,
    ])
  ).trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const psql = (sql, onData, database = "snoop_fixture") =>
    docker(
      [
        "exec",
        "-i",
        container,
        "psql",
        "-h",
        "127.0.0.1",
        "-X",
        "-A",
        "-t",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        database,
      ],
      sql,
      onData,
    );
  let ready = false;
  for (let n = 0; n < 60; n++) {
    try {
      await docker([
        "exec",
        container,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
        "-d",
        "snoop_fixture",
      ]);
      ready = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  assert.ok(ready, "isolated PostgreSQL must become ready");
  // The entrypoint's temporary initialization server only accepts Unix sockets.
  // Wait for TCP and use the same endpoint so bootstrap cannot hit that server
  // while it shuts down. Never retry SQL that may have partially applied.
  await psql(separationBootstrapSql + "\n" + (await separationInitializationSql()));
  await psql(
    await readFile("supabase/migrations/20261106150000_platform_club_separation.sql", "utf8"),
  );
  await psql(`INSERT INTO auth.users(id,email)VALUES('${uid(1)}','admin@example.test'),('${uid(3)}','owner@example.test');
 INSERT INTO clubs(id,name,slug)VALUES('${uid(101)}','Synthetic accounting','synthetic-accounting');
 INSERT INTO user_roles(user_id,club_id,role,permissions)VALUES('${uid(1)}','${uid(101)}','admin','{}'),('${uid(3)}','${uid(101)}','collaborator','{manage_members,use_cash}');
 INSERT INTO members(id,club_id,first_name,last_name,birth_date,dni_number,expires_at)VALUES('${uid(501)}','${uid(101)}','Persona','Sintética','1990-01-01','TEST-CONCURRENCY','2099-12-31');
 INSERT INTO product_categories(id,club_id,name,unit_type,is_smokeable)VALUES('${uid(201)}','${uid(101)}','Material','unit',false);
 INSERT INTO products(id,club_id,category_id,name,stock)VALUES('${uid(301)}','${uid(101)}','${uid(201)}','Cuaderno',20);
 INSERT INTO orders(id,club_id,member_id,created_by,total_cents,created_at)VALUES('${uid(701)}','${uid(101)}','${uid(501)}','${uid(3)}',1500,'2026-11-01T12:00:00Z');
 INSERT INTO order_items(order_id,club_id,product_id,product_name,unit_type,quantity,unit_price_cents,line_total_cents)VALUES('${uid(701)}','${uid(101)}','${uid(301)}','Cuaderno','unit',1,1500,1500);`);
  await psql(await readFile("docs/sql/SNOOP_FINANCIAL_REVERSALS_PROPOSED.sql", "utf8"));
  const prefix = `BEGIN;SET LOCAL ROLE authenticated;SELECT set_config('request.jwt.claim.sub','${uid(3)}',true);`;
  const cases = [];
  for (const [operation, call] of [
    [
      "annul",
      `SELECT annul_financial_order('${uid(501)}','${uid(701)}','Revisión contable sintética');`,
    ],
    ["refund", `SELECT record_financial_refund('${uid(701)}','cash','Devolución ya realizada');`],
  ]) {
    let mark;
    const locked = new Promise((r) => (mark = r));
    const first = psql(
      prefix +
        `SELECT id FROM orders WHERE id='${uid(701)}' FOR UPDATE;\n\\echo SNOOP_TEST_ROW_LOCKED\nSELECT pg_sleep(2);\n` +
        call +
        "COMMIT;",
      (d) => {
        if (d.includes("SNOOP_TEST_ROW_LOCKED")) mark();
      },
    );
    // Fail promptly if holder fails, rather than waiting forever for a marker.
    await Promise.race([
      locked,
      first.then(() => {
        throw new Error("holder ended without lock marker");
      }),
    ]);
    const followers = Array.from({ length: 6 }, () => psql(prefix + call + "COMMIT;"));
    let waiters = 0;
    for (let n = 0; n < 8; n++) {
      const sql = `SELECT count(*) FROM pg_stat_activity WHERE datname='snoop_fixture' AND wait_event_type='Lock' AND query LIKE '%${operation === "annul" ? "annul_financial_order" : "record_financial_refund"}%';`;
      waiters = Number((await psql(sql)).trim());
      if (waiters > 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const responses = await Promise.all([first, ...followers]);
    assert.ok(waiters > 0, "actual separate backends must contend for row locks");
    const ids = responses.map((text) =>
      text
        .split(/\r?\n/)
        .filter((line) => /^[a-f0-9-]{36}$/.test(line))
        .at(-1),
    );
    assert.ok(ids[0] && ids[0] !== uid(3) && ids.every((id) => id === ids[0]));
    const table = operation === "annul" ? "financial_order_reversals" : "financial_order_refunds";
    const count = Number((await psql(`SELECT count(*) FROM ${table};`)).trim());
    assert.equal(count, 1);
    cases.push({
      operation,
      sessions: 7,
      lockWaitersObserved: waiters,
      uniqueEntries: count,
      status: "PASS",
    });
  }
  assert.equal((await psql("SELECT total_cents FROM orders;")).trim(), "1500");
  assert.equal((await psql("SELECT delta_cents FROM financial_order_reversals;")).trim(), "-1500");
  assert.equal((await psql("SELECT cents FROM financial_order_refunds;")).trim(), "1500");
  assert.equal(Number((await psql("SELECT stock FROM products;")).trim()), 20);
  // Keep the historical-only regression above independent. A second empty
  // database on this same networkless server shares just the cluster roles.
  await psql("CREATE DATABASE snoop_full;");
  const full = (sql, onData) => psql(sql, onData, "snoop_full");
  const schemas = separationBootstrapSql.slice(
    separationBootstrapSql.indexOf("CREATE SCHEMA auth;"),
  );
  await full(schemas + "\n" + (await separationInitializationSql()));
  await full("CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;");
  for (const file of releaseSchemaFiles) await full(await readFile(file, "utf8"));
  await full(accountingSeedSql);
  const admin = `BEGIN;SET LOCAL ROLE authenticated;SET LOCAL "request.jwt.claim.sub"='${uid(1)}';`;
  const cashSession = uid(901),
    club = uid(101),
    member = uid(501),
    product = uid(301);
  await full(`${admin}INSERT INTO cash_sessions(id,user_id,club_id,opening_cash_cents)
     VALUES('${cashSession}','${uid(1)}','${club}',1000);COMMIT;`);
  const countRows = async (table) => Number((await full(`SELECT count(*) FROM ${table};`)).trim());
  const verifyStock = async (counter, store) => {
    const actual = (
      await full(`SELECT p.stock,sum(l.quantity) FILTER (WHERE location='dispensario'),
          sum(l.quantity) FILTER (WHERE location='almacen')
       FROM products p JOIN snoop_stock_locations l ON l.product_id=p.id AND l.club_id=p.club_id
       WHERE p.id='${product}' GROUP BY p.id;`)
    )
      .trim()
      .split("|")
      .map(Number);
    assert.deepEqual(actual, [Number((counter + store).toFixed(3)), counter, store]);
  };
  async function replay(operation, expression, table) {
    const before = await countRows(table);
    const sql = `${admin}SELECT ${expression} AS receipt;`;
    const replies = [];
    let signal;
    const ready = new Promise((resolve) => {
      signal = resolve;
    });
    // The first transaction has already changed rows, but has not committed.
    const first = full(sql + "\n\\echo RECEIPT_HELD\nSELECT pg_sleep(2);COMMIT;", (data) => {
      if (data.includes("RECEIPT_HELD")) signal();
    });
    await Promise.race([
      ready,
      first.then(() => {
        throw Error("Missing receipt marker");
      }),
    ]);
    const peers = Array.from({ length: 6 }, () => full(sql + "COMMIT;"));
    const all = Promise.all([first, ...peers]);
    let waiters = 0;
    for (let i = 0; i < 8; i++) {
      waiters = Number(
        (
          await full(
            "select count(*) from pg_stat_activity where datname='snoop_full' and wait_event_type='Lock';",
          )
        ).trim(),
      );
      if (waiters > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (const result of await all) {
      const match = result.split(/\r?\n/).find((line) => /^[a-f0-9-]{36}$/.test(line));
      assert.ok(match, `No confirmed id for ${operation}`);
      replies.push(match);
    }
    assert.ok(waiters > 0, `No database contention in ${operation}`);
    assert.equal(new Set(replies).size, 1);
    assert.equal(await countRows(table), before + 1);
    cases.push({
      operation,
      sessions: replies.length,
      lockWaitersObserved: waiters,
      uniqueEntries: 1,
      status: "PASS",
    });
    return replies[0];
  }
  await replay(
    "transfer",
    `snoop_transfer_stock('${product}',2.705,'dispensario','almacen','${uid(800)}')->>'id'`,
    "snoop_stock_transfers",
  );
  await verifyStock(7.295, 2.705);
  const lines = JSON.stringify([gramLine]);
  const sale = await replay(
    "checkout",
    `create_order_with_items_and_payment('${member}',null,'${lines}','cash','${uid(810)}')`,
    "orders",
  );
  assert.equal(await countRows("order_items"), 1);
  await verifyStock(6, 2.705);
  await replay(
    "annul_with_stock",
    `annul_financial_order('${member}','${sale}','Corrección concurrente')`,
    "financial_order_reversals",
  );
  await verifyStock(7.295, 2.705);
  await full(`${admin}select socio_wallet_set_club_enabled(true,true);COMMIT;`);
  await replay(
    "wallet_topup",
    `socio_wallet_topup_with_method('${club}','${member}','${cashSession}','${uid(820)}',2000,'card')->>'operationId'`,
    "socio_wallet_ledger",
  );
  const walletSale = await replay(
    "wallet_checkout",
    `socio_create_wallet_order('${member}',null,'${lines}','${uid(830)}')->>'orderId'`,
    "socio_wallet_ledger",
  );
  await verifyStock(6, 2.705);
  assert.equal(await countRows("orders"), 2);
  assert.equal(await countRows("socio_order_settlements"), 1);
  const balance = async () =>
    Number(
      (
        await full(`select balance_cents from socio_wallet_accounts where member_id='${member}';`)
      ).trim(),
    );
  assert.equal(await balance(), 500);
  await full(
    `${admin}select socio_cancel_wallet_order('${member}','${walletSale}','Corrección de prueba','${uid(840)}');COMMIT;`,
  );
  assert.equal(await balance(), 2000);
  await verifyStock(7.295, 2.705);
  // A holder and several independently connected operations must actually
  // overlap. This also catches inconsistent lock order (cash session/account).
  async function race(hold, after, contenders) {
    let signal;
    const locked = new Promise((resolve) => {
      signal = resolve;
    });
    const first = full(
      admin + hold + "\n\\echo SESSION_LOCKED\nSELECT pg_sleep(3);\n" + after + "COMMIT;",
      (data) => {
        if (data.includes("SESSION_LOCKED")) signal();
      },
    );
    await Promise.race([
      locked,
      first.then(() => {
        throw Error("Test row lock not acquired");
      }),
    ]);
    const others = contenders.map((sql) => full(admin + sql + "COMMIT;"));
    const complete = Promise.allSettled([first, ...others]);
    let waiters = 0;
    for (let n = 0; n < 10; n++) {
      waiters = Number(
        (
          await full(
            "select count(*) from pg_stat_activity where datname='snoop_full' and wait_event_type='Lock';",
          )
        ).trim(),
      );
      if (waiters === contenders.length) break;
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    const replies = await complete;
    for (const result of replies) if (result.status === "rejected") throw result.reason;
    assert.equal(waiters, contenders.length, "every contender must wait on the held lock");
    return { sessions: replies.length, lockWaitersObserved: waiters };
  }
  const walletCentsAfterRefund = await balance();
  const original = (
    await full(`select id from socio_wallet_ledger where operation_id='${uid(820)}';`)
  ).trim();
  const rechargeRace = await race(
    `select id from cash_sessions where id='${cashSession}' for update;`,
    `select socio_wallet_topup_with_method('${club}','${member}','${cashSession}','${uid(850)}',2000,'card');`,
    [
      `select socio_wallet_void_topup('${original}','${cashSession}','${uid(851)}','Reintegro de prueba','card',true);`,
    ],
  );
  assert.equal(await balance(), 2000);
  assert.equal(
    (
      await full(`select kind,count(*),sum(delta_cents) from socio_wallet_ledger
      group by kind order by kind;`)
    )
      .trim()
      .split(/\r?\n/)
      .join(","),
    "refund|1|1500,spend|1|-1500,topup|2|4000,topup_reversal|1|-2000",
  );
  cases.push({ operation: "topup_during_void", ...rechargeRace, uniqueEntries: 2, status: "PASS" });

  // A membership renewal locks the member before posting a receipt. A topup
  // retry for that member must wait without holding the drawer itself.
  const plan = uid(410);
  await full(`insert into membership_plans(id,club_id,name,price_cents,duration_days)
    values('${plan}','${club}','Renovación sintética',500,30);`);
  const renewalRace = await race(
    `select id from members where id='${member}' for update;`,
    `select confirm_membership_with_receipt(jsonb_build_object('id','${member}'),'${plan}',
      'card','${uid(852)}',true,'2099-12-31',500);`,
    [
      `select socio_wallet_topup_with_method('${club}','${member}','${cashSession}','${uid(850)}',2000,'card');`,
    ],
  );
  assert.equal(await balance(), 2000);
  assert.equal(await countRows("socio_wallet_ledger"), 5);
  assert.equal(
    (
      await full(`select r.amount_cents,r.payment_method,r.cash_session_id='${cashSession}',m.expires_at
    from membership_receipts r join members m on m.id=r.member_id where r.request_id='${uid(852)}';`)
    ).trim(),
    "500|card|t|2100-01-30",
  );
  cases.push({
    operation: "renewal_during_topup_retry",
    ...renewalRace,
    uniqueEntries: 1,
    status: "PASS",
  });

  await full(`${admin}select socio_wallet_set_club_enabled(false,true);COMMIT;`);
  const closeRace = await race(
    `update cash_sessions set status='closed', closing_cash_cents=2500 where id='${cashSession}';`,
    "",
    [
      `select create_order_with_items_and_payment('${member}',null,'${lines}','cash','${uid(860)}');`,
      `select record_membership_receipt('${club}','${member}',500,'cash','Cuota simultánea','${uid(861)}');`,
    ],
  );
  const tied = (
    await full(`select o.cash_session_id is null,r.cash_session_id is null,r.session_captured,
      s.status,s.closing_cash_cents,s.closed_by='${uid(1)}',
      o.created_at >= s.closed_at,r.recorded_at >= s.closed_at
    from orders o cross join membership_receipts r cross join cash_sessions s
    where o.checkout_request_id='${uid(860)}' and r.request_id='${uid(861)}' and s.id='${cashSession}';`)
  ).trim();
  assert.equal(tied, "t|t|t|closed|2500|t|t|t");
  assert.equal(await countRows("orders"), 3);
  assert.equal(await countRows("membership_receipts"), 2);
  cases.push({
    operation: "close_during_checkout_and_fee",
    ...closeRace,
    uniqueEntries: 2,
    status: "PASS",
  });
  await verifyStock(6, 2.705);
  const last = (
    await full(`select id from orders where checkout_request_id='${uid(860)}';`)
  ).trim();
  await full(
    `${admin}select annul_financial_order('${member}','${last}','Ajuste de prueba');COMMIT;`,
  );
  await verifyStock(7.295, 2.705);
  const version = (await psql("SHOW server_version;")).trim();
  const result = {
    releaseSchemaSources: releaseSchemaFiles.length,
    engine: `PostgreSQL ${version}`,
    image,
    synthetic: true,
    remoteDatabase: false,
    network: "none",
    publicPorts: false,
    cases,
    stockUnchanged: true,
    fullSchemaStockRestored: true,
    walletCentsAfterRefund,
    paymentExecuted: false,
  };
  await writeFile(
    "docs/FINANCIAL_CONCURRENCY_RESULTS.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} finally {
  if (container) await docker(["rm", "--force", "--volumes", container]);
}
