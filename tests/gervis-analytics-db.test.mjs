import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import {
  accountingFixtureSql,
  accountingSchemaFiles,
  accountingSeedSql,
} from "./helpers/accounting-db.mjs";
import { releaseSchemaFiles } from "./helpers/release-db.mjs";
import { uid } from "./helpers/separation-db.mjs";
import { runAnalytics } from "../src/lib/gervis-snoop/analytics.server.ts";
import { currentProject } from "../src/lib/voice/project.server.ts";

const club = uid(101);
const url = "https://" + currentProject() + ".supabase.co";
const yesterday = "2025-03-29";
const key = "synthetic-publishable";

// Exercise the release schema and its actual policies using each actor's
// authenticated role. The HTTP boundary and provider tool calls are synthetic.
async function asActor(db, actor, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
    return (await tx.query(sql, params)).rows;
  });
}

async function connection(db, n) {
  const actor = uid(n);
  const [{ access }] = await asActor(db, actor, "select snoop_access_context() as access");
  const jwt = "synthetic-" + n;
  const fetch = async (input, init) => {
    const target = new URL(String(input)),
      fields = target.searchParams;
    assert.equal(target.origin, url);
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bearer " + jwt);
    assert.equal(headers.get("apikey"), key);
    assert.equal(headers.get("cache-control"), "no-store");
    if (target.pathname === "/rest/v1/rpc/socio_wallet_cash_evidence") {
      assert.equal(init.method, "POST");
      const { p_start, p_end } = JSON.parse(init.body);
      const [{ evidence }] = await asActor(
        db,
        actor,
        "select socio_wallet_cash_evidence($1,$2) as evidence",
        [p_start, p_end],
      );
      return Response.json(evidence);
    }
    assert.ok(["HEAD", "GET"].includes(init.method));
    const table = target.pathname.split("/").at(-1);
    assert.ok(
      [
        "members",
        "membership_receipts",
        "orders",
        "snoop_expenses",
        "stock_movements",
        "products",
      ].includes(table),
    );
    assert.equal(fields.get("club_id"), "eq." + access.clubId);
    const projection = fields.get("select");
    assert.match(projection, /^[a-z_,]+$/);
    assert.doesNotMatch(projection, /member_name|operator_name|description|email|phone|dni/);
    if (init.method === "HEAD") {
      assert.equal(projection, "id");
      assert.equal(headers.get("prefer"), "count=exact");
    }
    const filters = [],
      params = [];
    const operators = { eq: "=", neq: "<>", gte: ">=", lt: "<", lte: "<=", like: "like" };
    for (const [field, expr] of fields) {
      if (["select", "limit", "offset", "order"].includes(field)) continue;
      assert.match(field, /^[a-z_]+$/);
      if (expr === "is.null") {
        filters.push(field + " is null");
        continue;
      }
      const dot = expr.indexOf("."),
        op = expr.slice(0, dot);
      assert.ok(Object.hasOwn(operators, op));
      params.push(expr.slice(dot + 1));
      filters.push(field + " " + operators[op] + " $" + params.length);
    }
    const rows = await asActor(
      db,
      actor,
      "select " +
        projection +
        " from " +
        table +
        " where " +
        filters.join(" and ") +
        " order by id",
      params,
    );
    const start = Number(fields.get("offset") ?? 0);
    const page = rows.slice(start, start + Number(fields.get("limit") ?? 1000));
    const bounds = page.length ? start + "-" + (start + page.length - 1) : "*";
    const response = { headers: { "content-range": bounds + "/" + rows.length } };
    return init.method === "HEAD" ? new Response(null, response) : Response.json(page, response);
  };
  return { actor, access, key, jwt, url, fetch };
}

async function seed(db) {
  await db.exec(`
    update products set created_at='2025-03-29 23:00Z';
    insert into stock_movements(club_id,product_id,created_by,delta,reason,created_at)
      select '${club}','${uid(301)}','${uid(1)}',delta,'administrative_adjustment','2025-03-29 22:00Z'
      from (values (1),(-1)) as adjustment(delta);
    update members set created_at='2025-03-29 23:00Z',expires_at='2025-03-31' where id in ('${uid(501)}','${uid(502)}');
    insert into members(id,club_id,first_name,last_name,birth_date,dni_number,expires_at,dni_photo_path,signature_path,contract_signed_at,contract_version,created_at)
    select gen_random_uuid(),club_id,first_name,last_name,birth_date,'DUMMY-'||n,day::date,dni_photo_path,signature_path,contract_signed_at,contract_version,at::timestamptz
      from members cross join (values
        (1,'2025-03-30','2025-03-29 12:00Z'),
        (2,'2025-04-02','2025-03-30 21:59Z'),
        (3,'2025-04-15','2025-03-20 12:00Z')
       ) as m(n,day,at) where id='${uid(501)}';
    insert into orders(id,club_id,member_id,created_by,total_cents,payment_method,created_at) values
      ('${uid(601)}','${club}','${uid(501)}','${uid(1)}',1000,'cash','2025-03-29 23:00Z'),
      ('${uid(602)}','${club}','${uid(501)}','${uid(3)}',500,'card','2025-03-30 14:00Z'),
      ('${uid(603)}','${club}','${uid(501)}','${uid(1)}',700,'wallet','2025-03-30 15:00Z'),
      ('${uid(604)}','${club}','${uid(501)}','${uid(1)}',9999,'cash','2025-03-30 16:00Z'),
      ('${uid(605)}','${club}','${uid(501)}','${uid(1)}',1200,'cash','2025-03-29 12:00Z'),
      ('${uid(606)}','${club}','${uid(501)}','${uid(1)}',1000,'cash','2025-03-30 22:00Z'),
      ('${uid(607)}','${uid(102)}','${uid(502)}','${uid(2)}',100000,'cash','2025-03-30 16:00Z'),
      ('${uid(608)}','${club}','${uid(501)}','${uid(3)}',100,null,'2025-03-30 21:59Z'),
      ('${uid(609)}','${club}','${uid(501)}','${uid(1)}',3600,'cash','2025-02-28 15:00Z');
    insert into membership_receipts(club_id,member_id,member_number,member_name,recorded_by,operator_name,recorded_at,amount_cents,payment_method,description,request_id) values
      ('${club}','${uid(501)}','1','PRIVATE','${uid(1)}','PRIVATE','2025-03-29 23:00Z',200,'cash','Renovación: Anual',gen_random_uuid()),
      ('${club}','${uid(501)}','1','PRIVATE','${uid(3)}','PRIVATE','2025-03-30 21:59Z',300,'transfer','Inscripción: Anual',gen_random_uuid()),
      ('${club}','${uid(501)}','1','PRIVATE','${uid(1)}','PRIVATE','2025-03-29 15:00Z',300,'cash','Otra cuota',gen_random_uuid()),
      ('${club}','${uid(501)}','1','PRIVATE','${uid(1)}','PRIVATE','2025-02-28 12:00Z',450,'cash','Otra cuota',gen_random_uuid()),
      ('${uid(102)}','${uid(502)}','2','PRIVATE','${uid(2)}','PRIVATE','2025-03-30 15:00Z',10000,'cash','Renovación: Anual',gen_random_uuid());
    insert into snoop_expenses(club_id,created_by,amount_cents,payment_method,occurred_on,cancelled_at,description,category,request_id)
      select '${club}','${uid(1)}',amount,method,day::date,case when cancelled then now() end,'PRIVATE','otros',gen_random_uuid() from (values
        (400,'efectivo','2025-03-30',false),(600,'banco','2025-03-30',false),
        (800,'pendiente','2025-03-30',false),(5000,'efectivo','2025-03-30',true),
        (1200,'banco','2025-03-29',false),(900,'efectivo','2025-03-19',false),
        (1100,'banco','2025-02-13',false)
      ) as e(amount,method,day,cancelled);
  `);
  await asActor(db, uid(1), "select annul_financial_order($1,$2,'Synthetic reversal')", [
    uid(501),
    uid(604),
  ]);
}

test("GERVIS scoped analytics on disposable release database", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  // Populate historical entries before the release locks timestamps to checkout time.
  await db.exec(await accountingFixtureSql());
  await db.exec(accountingSeedSql);
  await seed(db);
  for (const file of releaseSchemaFiles.slice(accountingSchemaFiles.length))
    await db.exec(await readFile(file, "utf8"));
  const admin = await connection(db, 1);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2025-03-30T21:59:59Z") });
  // Script only the provider's structured interpretation. Every value below
  // is computed by the same authenticated read used by the voice gateway.
  const conversations = [
    [
      ["EN How many products did we add today?", { metric: "new_products", period: "today" }, 2],
      [
        "IT Quanti movimenti di magazzino ieri?",
        { metric: "stock_movements", period: "yesterday" },
        2,
      ],
      ["ES ¿Y cuántos movimientos hoy?", { period: "today" }, 0],
    ],
    [
      ["IT Quanto abbiamo incassato oggi?", { metric: "receipts", period: "today" }, "21.00"],
      [
        "ES ¿Y en comparación con ayer?",
        { compare_previous: true },
        "21.00",
        {
          from: yesterday,
          to: yesterday,
          euros: "15.00",
          difference_euros: "6.00",
          change_percent: 40,
        },
      ],
      [
        "EN Now compare cash only.",
        { cash_only: true },
        "12.00",
        {
          from: yesterday,
          to: yesterday,
          euros: "15.00",
          difference_euros: "-3.00",
          change_percent: -20,
        },
      ],
      ["IT E solo ieri, sempre in contanti?", { period: "previous" }, "15.00"],
      [
        "ES ¿Y todas las formas de pago del mes pasado?",
        { period: "last_month", cash_only: false },
        "40.50",
      ],
      [
        "EN Compare that month with the one before.",
        { compare_previous: true },
        "40.50",
        {
          from: "2025-01-01",
          to: "2025-01-31",
          euros: "0.00",
          difference_euros: "40.50",
          change_percent: null,
        },
      ],
    ],
    [
      ["EN What was today's sales value?", { metric: "sales", period: "today" }, "23.00"],
      ["IT Di queste, solo le vendite pagate in contanti.", { cash_only: true }, "10.00"],
      ["ES ¿Cuánto ingresamos por cuotas hoy?", { metric: "membership_fees" }, "5.00"],
      ["EN How much of that was cash?", { cash_only: true }, "2.00"],
      ["ES ¿Y ayer solo en efectivo?", { period: "yesterday" }, "3.00"],
      [
        "IT Quanti pagamenti di quote abbiamo registrato tra ieri e oggi?",
        { metric: "membership_receipts", last_days: 2 },
        3,
      ],
      [
        "EN How many of those receipts are labelled as renewals?",
        { metric: "renewal_receipts" },
        1,
      ],
      ["ES ¿Cuántos de esos recibos de renovación son de ayer?", { period: "yesterday" }, 0],
    ],
    [
      ["ES ¿Cuánto gastamos hoy?", { metric: "expenses", period: "today" }, "10.00"],
      [
        "IT Qual è la variazione percentuale rispetto a ieri?",
        { compare_previous: true },
        "10.00",
        {
          from: yesterday,
          to: yesterday,
          euros: "12.00",
          difference_euros: "-2.00",
          change_percent: -16.67,
        },
      ],
      [
        "EN And just today's cash expenses, without comparing?",
        { compare_previous: false, cash_only: true },
        "4.00",
      ],
      ["ES ¿Y cuánto queda pendiente de pago hoy?", { metric: "pending_expenses" }, "8.00"],
      [
        "EN What did we pay in expenses this week?",
        { period: "this_week", metric: "expenses" },
        "22.00",
      ],
      ["IT E la settimana scorsa?", { period: "last_week" }, "9.00"],
      [
        "ES Y los gastos pagados de este mes, comparados con el anterior.",
        { period: "this_month", compare_previous: true },
        "31.00",
        {
          from: "2025-02-01",
          to: "2025-02-28",
          euros: "11.00",
          difference_euros: "20.00",
          change_percent: 181.82,
        },
      ],
    ],
    [
      [
        "IT Quanti nuovi soci abbiamo registrato oggi?",
        { metric: "new_members", period: "today" },
        2,
      ],
      [
        "EN Compare that count to yesterday.",
        { compare_previous: true },
        2,
        { from: yesterday, to: yesterday, count: 1, difference_count: 1, change_percent: 100 },
      ],
      ["ES ¿Cuántas cuotas caducan hoy?", { metric: "expiring_memberships" }, 1],
      ["IT E quante scadono nei prossimi sette giorni, incluso oggi?", { next_days: 7 }, 3],
      ["EN How many expire next week?", { period: "next_week" }, 2],
      ["ES ¿Y el mes próximo?", { period: "next_month" }, 2],
      ["IT Invece in tutto questo mese?", { period: "this_month" }, 2],
      [
        "EN How many memberships expire from April 1 to 10?",
        { from: "2025-04-01", to: "2025-04-10" },
        1,
      ],
    ],
    [
      [
        "IT Quanti ordini di oggi sono stati completati?",
        { metric: "completed_orders", period: "today" },
        4,
      ],
      ["ES ¿Y cuántos de hoy están anulados?", { metric: "cancelled_orders" }, 1],
      ["EN How many cancellations among orders placed this week?", { period: "this_week" }, 1],
      [
        "IT E quelli completati degli ultimi sette giorni?",
        { metric: "completed_orders", last_days: 7 },
        5,
      ],
      [
        "ES ¿Cuántos socios registramos del 19 al 29 de marzo?",
        { metric: "new_members", from: "2025-03-19", to: yesterday },
        2,
      ],
      ["EN What about the preceding eleven days?", { period: "previous" }, 0],
    ],
  ];
  for (const turns of conversations) {
    let previous;
    for (const [phrase, args, expected, comparison] of turns) {
      await t.test(phrase, async () => {
        const { context, summary } = await runAnalytics(admin, args, previous);
        assert.equal(summary.scope, "club");
        assert.equal(summary.euros ?? summary.count, expected);
        assert.deepEqual(summary.comparison, comparison);
        assert.doesNotMatch(
          JSON.stringify({ context, summary }),
          /PRIVATE|DUMMY|synthetic|00000000-0000|cents/i,
        );
        previous = context;
      });
    }
  }

  await t.test(
    "RLS and actor filters isolate clubs and collaborators even after follow-ups",
    async () => {
      const other = await connection(db, 2),
        cashier = await connection(db, 3),
        reporter = await connection(db, 4);
      const query = { metric: "receipts", period: "today" };
      const { context } = await runAnalytics(admin, query);
      assert.equal((await runAnalytics(other, query)).summary.euros, "1100.00");
      await assert.rejects(runAnalytics(cashier, { cash_only: true }, context), /AUTH_FORBIDDEN/);
      await assert.rejects(
        runAnalytics(reporter, { metric: "expenses" }, context),
        /AUTH_FORBIDDEN/,
      );
      await assert.rejects(
        runAnalytics(reporter, { metric: "new_members" }, context),
        /AUTH_FORBIDDEN/,
      );
      const receipt = await runAnalytics(cashier, { metric: "membership_receipts" }, context);
      assert.equal(receipt.summary.scope, "own");
      assert.equal(receipt.summary.count, 1);
      const renewal = await runAnalytics(cashier, { metric: "renewal_receipts" }, receipt.context);
      assert.equal(renewal.summary.count, 0);
      assert.equal(renewal.summary.scope, "own");
      assert.equal(
        (await runAnalytics(reporter, { metric: "completed_orders" }, context)).summary.count,
        0,
      );
      assert.equal(
        (await runAnalytics(cashier, { metric: "completed_orders" }, context)).summary.count,
        2,
      );
    },
  );
});
