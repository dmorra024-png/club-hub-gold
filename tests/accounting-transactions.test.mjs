import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uid } from "./helpers/separation-db.mjs";
import {
  accountingFixtureSql,
  accountingSchemaFiles,
  accountingSeedSql,
  gramLine,
  unitLine,
} from "./helpers/accounting-db.mjs";

const member = uid(501),
  club = uid(101),
  product = uid(301),
  session = uid(901);
async function fixture(t, files) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await accountingFixtureSql(files));
  await db.exec(accountingSeedSql);
  const read = async (sql, params = []) => (await db.query(sql, params)).rows;
  const actor = (n, sql, params = []) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid(n)]);
      return (await tx.query(sql, params)).rows;
    });
  const call = async (n, expression, params) =>
    (await actor(n, "select " + expression + " as result", params))[0].result;
  const pay = (lines, request = uid(701), n = 1, method = "cash", id = member) =>
    call(n, "create_order_with_items_and_payment($1,null,$2,$3,$4)", [
      id,
      JSON.stringify(lines),
      method,
      request,
    ]);
  const stock = async (id = product) =>
    (
      await read(
        `select p.stock::float8 as total,
    coalesce(sum(l.quantity) filter(where l.location='dispensario'),0)::float8 as counter,
    coalesce(sum(l.quantity) filter(where l.location='almacen'),0)::float8 as store
    from public.products p left join public.snoop_stock_locations l on l.product_id=p.id
    and l.club_id=p.club_id where p.id=$1 group by p.id`,
        [id],
      )
    )[0];
  const open = () =>
    actor(
      1,
      "insert into cash_sessions(id,user_id,club_id,opening_cash_cents) values($1,$2,$3,1000)",
      [session, uid(1), club],
    );
  return { db, read, actor, call, pay, stock, open };
}

test("checkout migration accepts the baseline without optional wallet or reversal modules", async (t) => {
  const { pay, read } = await fixture(
    t,
    accountingSchemaFiles.filter((file) => file.startsWith("supabase/migrations/")),
  );
  const id = await pay([gramLine]);
  assert.equal(await pay([gramLine]), id);
  assert.deepEqual(await read("select payment_method,total_cents from orders"), [
    { payment_method: "cash", total_cents: 1500 },
  ]);
});

test("complete accounting schema rejects invalid or unauthorized cart lines atomically", async (t) => {
  const { actor, pay, read, call, stock } = await fixture(t);
  await assert.rejects(
    call(1, "create_order_with_items($1,null,$2)", [member, JSON.stringify([gramLine])]),
    /permission denied/,
  );
  await assert.rejects(
    call(1, "create_order_with_items_and_payment($1,null,$2,'cash')", [
      member,
      JSON.stringify([gramLine]),
    ]),
    /permission denied/,
  );
  await assert.rejects(
    actor(1, "insert into orders(member_id,club_id,total_cents) values($1,$2,100)", [member, club]),
    /permission denied/,
  );
  for (const lines of [
    [],
    [null],
    [{ ...gramLine, product_id: null }],
    [{ ...gramLine, product_id: uid(302) }],
    [{ ...gramLine, unit_type: "unit" }],
    [{ ...gramLine, quantity: 1.2501 }],
    [{ ...gramLine, quantity: -1 }],
    [{ ...gramLine, unit_price_cents: 1 }],
    [{ ...gramLine, product_name: "Otro" }],
    [{ ...gramLine, line_total_cents: 1 }],
    [{ ...gramLine, merma: 0.063 }],
    [{ ...gramLine, merma: -0.001 }],
    [{ ...gramLine, merma: 0.0001 }],
    [{ ...unitLine, merma: 0.01 }],
    [{ ...unitLine, quantity: 0.5, line_total_cents: 125 }],
    [gramLine, { ...unitLine, quantity: 5, line_total_cents: 1250 }],
  ])
    await assert.rejects(
      pay(lines),
      (e) => ["22023", "23514"].includes(e.code),
      JSON.stringify(lines),
    );
  await assert.rejects(pay([gramLine], uid(702), 4), /Club operation denied/);
  await assert.rejects(pay([gramLine], uid(702), 2), /Club not authorized/);
  await assert.rejects(pay([gramLine], uid(702), 1, "cash", uid(502)), /Club not authorized/);
  await assert.rejects(pay([gramLine], uid(702), 1, "wallet"), /Método de pago/);
  assert.deepEqual(await read("select id from orders"), []);
  assert.deepEqual(await read("select id from stock_movements where reason='sale'"), []);
  assert.deepEqual(await stock(), { total: 10, counter: 10, store: 0 });
  assert.deepEqual(
    await actor(2, "select * from snoop_stock_locations where club_id=$1", [club]),
    [],
  );
  await assert.rejects(
    call(3, "snoop_inventory_cost_report(current_date)"),
    /Informe no autorizado/,
  );
});

test("transfer, checkout, reversal including merma and audited refund balance by location and club", async (t) => {
  const { actor, call, pay, read, stock, open } = await fixture(t);
  await open();
  await assert.rejects(open(), (e) => e.code === "23505");
  const move = (n, qty) =>
    call(n, "snoop_transfer_stock($1,$2,'dispensario','almacen',$3)", [product, qty, uid(801)]);
  await assert.rejects(move(2, 7), /no disponible/);
  await assert.rejects(move(3, 7), /no autorizada/);
  assert.equal((await move(1, 8.705)).status, "applied");
  assert.equal((await move(1, 8.705)).status, "already_applied");
  await assert.rejects(move(1, 7), /reutilizada/);
  await assert.rejects(pay([gramLine, gramLine]), /Stock insuficiente en dispensario/);
  assert.deepEqual(await stock(), { total: 10, counter: 1.295, store: 8.705 });
  const sale = await pay([gramLine, unitLine]);
  assert.equal(await pay([gramLine, unitLine]), sale);
  await assert.rejects(pay([gramLine]), /Solicitud ya registrada/);
  await assert.rejects(pay([gramLine, unitLine], uid(701), 3), /Solicitud ya registrada/);
  await assert.rejects(
    actor(1, "update orders set payment_method='card' where id=$1", [sale]),
    /permission denied/,
  );
  await assert.rejects(
    actor(1, "update order_items set line_total_cents=0 where order_id=$1", [sale]),
    /permission denied/,
  );
  assert.deepEqual(await stock(), { total: 8.705, counter: 0, store: 8.705 });
  assert.deepEqual(await stock(uid(303)), { total: 3, counter: 3, store: 0 });
  assert.deepEqual(await read("select total_cents,payment_method,cash_session_id from orders"), [
    { total_cents: 1750, payment_method: "cash", cash_session_id: session },
  ]);
  const report = () =>
    call(1, "snoop_product_economics_report((now() at time zone 'Europe/Madrid')::date)");
  assert.equal((await report()).totals.actual_revenue, 17.5);
  const annul = (n) =>
    call(n, "annul_financial_order($1,$2,'Corrección de prueba')", [member, sale]);
  await assert.rejects(annul(2), /Registro no disponible/);
  await assert.rejects(annul(3), /propias/);
  assert.equal(await annul(1), sale);
  assert.equal(await annul(1), sale);
  await assert.rejects(pay([gramLine, unitLine]), /anulada/);
  const refund = () =>
    call(1, "record_financial_refund($1,'cash','Devolución ya realizada')", [sale]);
  assert.equal(await refund(), await refund());
  assert.deepEqual(await read("select delta_cents::int from financial_order_reversals"), [
    { delta_cents: -1750 },
  ]);
  assert.deepEqual(await read("select cents::int,cash_session_id from financial_order_refunds"), [
    { cents: 1750, cash_session_id: session },
  ]);
  assert.deepEqual(await stock(), { total: 10, counter: 1.295, store: 8.705 });
  assert.deepEqual(await stock(uid(303)), { total: 4, counter: 4, store: 0 });
  assert.equal((await report()).totals.actual_revenue, 0);
  assert.deepEqual(await actor(2, "select * from financial_order_reversals"), []);
  const close = () =>
    actor(
      1,
      "update cash_sessions set status='closed', closing_cash_cents=1000 where id=$1 returning closed_by",
      [session],
    );
  assert.deepEqual(await close(), [{ closed_by: uid(1) }]);
  await assert.rejects(close(), /immutable/);
  // 10 EUR at 17.50 EUR/g rounds to .571 g. The reverse multiplication
  // would incorrectly charge 9.99 EUR. A changed catalog price still fails.
  await actor(1, "update products set sell_price=17.50 where id=$1", [product]);
  await assert.rejects(pay([gramLine], uid(712)), /ORDER_PRICE_MISMATCH/);
  const byEuro = {
    ...gramLine,
    quantity: 0.571,
    unit_price_cents: 1750,
    line_total_cents: 1000,
    merma: 0,
  };
  await pay([byEuro], uid(712), 1, "card");
  assert.deepEqual(
    await read("select total_cents,cash_session_id from orders where status='completed'"),
    [{ total_cents: 1000, cash_session_id: null }],
  );
});

test("Monedero atomic settlement, insufficient balance, refund once and signed cash evidence", async (t) => {
  const { actor, call, open, pay, stock, read } = await fixture(t);
  await open();
  await call(1, "socio_wallet_set_club_enabled(true,true)");
  await assert.rejects(pay([gramLine]), /Forma de pago/);
  const topup = (n, method = "card") =>
    call(n, "socio_wallet_topup_with_method($1,$2,$3,$4,2000,$5)", [
      club,
      member,
      session,
      uid(910),
      method,
    ]);
  await assert.rejects(topup(2), /NOT_AUTHORIZED/);
  assert.equal((await topup(1)).balanceCents, 2000);
  assert.equal((await topup(1)).status, "duplicate");
  await assert.rejects(topup(1, "cash"), /distinto/);
  const spend = (request = uid(912)) =>
    call(1, "socio_create_wallet_order($1,null,$2,$3)", [
      member,
      JSON.stringify([gramLine]),
      request,
    ]);
  const paid = await spend();
  assert.equal(paid.balanceCents, 500);
  assert.equal((await spend()).duplicate, true);
  await assert.rejects(spend(uid(913)), /INSUFFICIENT_BALANCE/);
  assert.deepEqual(await stock(), { total: 8.705, counter: 8.705, store: 0 });
  assert.deepEqual(await read("select id from orders"), [{ id: paid.orderId }]);
  const [{ id: receipt }] = await read("select id from socio_wallet_ledger where kind='topup'");
  const revoke = (method = "card") =>
    call(1, "socio_wallet_void_topup($1,$2,$3,'Anulación sintética',$4,true)", [
      receipt,
      session,
      uid(914),
      method,
    ]);
  await assert.rejects(revoke(), /CREDITS_ALREADY_USED/);
  await assert.rejects(
    call(1, "annul_financial_order($1,$2,'Corrección pendiente')", [member, paid.orderId]),
    /ATOMIC_REFUND/,
  );
  const result = await call(1, "socio_cancel_wallet_order($1,$2,'Corrección de prueba',$3)", [
    member,
    paid.orderId,
    uid(915),
  ]);
  assert.equal(result.balanceCents, 2000);
  assert.deepEqual(await stock(), { total: 10, counter: 10, store: 0 });
  await assert.rejects(
    call(1, "record_financial_refund($1,'cash','Duplicado prohibido')", [paid.orderId]),
    /créditos/,
  );
  await assert.rejects(revoke(null), /requires_method/);
  assert.equal((await revoke()).balanceCents, 0);
  assert.equal((await revoke()).status, "duplicate");
  assert.deepEqual(
    await read(
      "select sum(delta_cents)::int as balance,count(*)::int as entries from socio_wallet_ledger",
    ),
    [{ balance: 0, entries: 4 }],
  );
  const evidence = (n) =>
    call(n, "socio_wallet_cash_evidence(now()-interval '1 day',now()+interval '1 day')");
  const receipts = await evidence(1);
  assert.equal(receipts.walletOrders[0].amountCents, 1500);
  assert.deepEqual(
    receipts.topups.map((t) => t.amountCents).sort((a, b) => a - b),
    [-2000, 2000],
  );
  assert.ok(receipts.topups.every((t) => t.paymentMethod === "card"));
  assert.deepEqual(await evidence(2), { walletOrders: [], topups: [] });
  assert.deepEqual(await actor(2, "select * from socio_wallet_ledger"), []);
});

test("located product, transfer and correction retain thousandths without changing price precision", async (t) => {
  const { call, stock, read } = await fixture(t);
  const values = {
    name: "Té verde",
    category_id: uid(201),
    stock: 1.005,
    buy_price: 1.25,
    sell_price: 8.75,
  };
  const create = (override = {}, destination = "almacen") =>
    call(1, "snoop_create_product_located($1,$2,$3)", [
      JSON.stringify({ ...values, ...override }),
      destination,
      uid(950),
    ]);
  await assert.rejects(create({ buy_price: 1.255 }), (e) => e.code === "22023");
  await assert.rejects(create({ category_id: uid(203) }), /entero/);
  await assert.rejects(create({ stock: 1.0051 }), (e) => e.code === "22023");
  await assert.rejects(create({}, null), (e) => e.code === "22023");
  const id = await create();
  assert.equal(await create(), id);
  await assert.rejects(create({ stock: 1.006 }), (e) => e.code === "23505");
  assert.deepEqual(await stock(id), { total: 1.005, counter: 0, store: 1.005 });
  const transfer = (actor, target = id, origin = "almacen") =>
    call(actor, "snoop_transfer_stock($1,0.125,$2,'dispensario',$3)", [target, origin, uid(951)]);
  await assert.rejects(transfer(1, id, null), (e) => e.code === "22023");
  await assert.rejects(transfer(1, uid(303)), /unidades enteras/);
  const receipt = await transfer(1);
  assert.equal(receipt.status, "applied");
  assert.equal((await transfer(1)).id, receipt.id);
  await read("update user_roles set permissions='{manage_products}' where user_id=$1", [uid(3)]);
  await assert.rejects(transfer(3), (e) => e.code === "23505");
  assert.deepEqual(await stock(id), { total: 1.005, counter: 0.125, store: 0.88 });
  const change = (user, delta, expected = 1.005, reason = "Recuento") =>
    call(user, "adjust_administrative_stock($1,$2,$3,$4)", [id, delta, expected, reason]);
  await assert.rejects(change(2, -0.005), (e) => e.code === "42501");
  await assert.rejects(change(1, -0.0051), (e) => e.code === "22023");
  await assert.rejects(change(1, -0.005, 1.005, " "), (e) => e.code === "22023");
  await assert.rejects(change(1, -0.126), /insuficiente en dispensario/);
  assert.equal(Number(await change(1, -0.01)), 0.995);
  await assert.rejects(change(3, -0.01), (e) => e.code === "40001");
  assert.equal(Number(await change(1, -0.005, 0.995)), 0.99);
  assert.equal(Number(await change(1, 0.005, 0.99)), 0.995);
  await assert.rejects(
    call(1, "save_administrative_product($1,$2)", [id, JSON.stringify(values)]),
    /Corregir stock/,
  );
  const edit = { ...values, name: "Té verde nuevo", stock: 0.995 };
  assert.equal(
    await call(1, "save_administrative_product_checked($1,$2,$3)", [
      id,
      JSON.stringify(edit),
      0.995,
    ]),
    id,
  );
  assert.deepEqual(await stock(id), { total: 0.995, counter: 0.115, store: 0.88 });
  assert.deepEqual(
    await read(
      "select sum(delta)::float8 as total,count(*)::int as entries from stock_movements where product_id=$1",
      [id],
    ),
    [{ total: 0.995, entries: 4 }],
  );
});

test("supplier, purchase and expense enforce author, club, unique requests and audited cancellation", async (t) => {
  const { actor, call, read } = await fixture(t);
  const supplier = uid(970),
    expense = uid(971);
  await actor(
    1,
    "insert into snoop_suppliers(id,club_id,name,created_by) values($1,$2,'Prueba',$3)",
    [supplier, club, uid(1)],
  );
  const purchase = (user, clubId, status) =>
    actor(
      user,
      "insert into snoop_purchases(club_id,request_id,supplier_id,description,amount_cents,status,created_by) values($1,$2,$3,'Compra',125,$4,$5)",
      [clubId, uid(972), supplier, status, uid(user)],
    );
  await assert.rejects(purchase(2, uid(102), "pendiente"), (e) => e.code === "23503");
  await assert.rejects(purchase(1, club, "cancelado"), (e) => e.code === "42501");
  await purchase(1, club, "pendiente");
  await assert.rejects(purchase(1, club, "pendiente"), (e) => e.code === "23505");
  const record = (user, creator = user, cancelled = false) =>
    actor(
      user,
      `insert into snoop_expenses(id,club_id,request_id,supplier_id,category,description,amount_cents,payment_method,created_by${cancelled ? ",cancelled_at" : ""}) values($1,$2,$3,$4,'otros','Compra',125,'banco',$5${cancelled ? ",now()" : ""})`,
      [expense, club, uid(973), supplier, uid(creator)],
    );
  await assert.rejects(record(1, 1, true), (e) => e.code === "42501");
  await assert.rejects(record(1, 3), (e) => e.code === "42501");
  await assert.rejects(record(2), (e) => e.code === "42501");
  await assert.rejects(record(4), (e) => e.code === "42501");
  await record(1);
  await assert.rejects(record(1), (e) => e.code === "23505");
  assert.deepEqual(await actor(2, "select id from snoop_expenses"), []);
  const cancel = (user, reason = "Duplicado") =>
    call(user, "snoop_cancel_expense($1,$2)", [expense, reason]);
  await assert.rejects(cancel(2), (e) => e.code === "42501");
  await assert.rejects(cancel(4), (e) => e.code === "42501");
  assert.equal(await cancel(1), expense);
  assert.equal(await cancel(1), expense);
  await assert.rejects(cancel(1, "Otra razón"), (e) => e.code === "22023");
  assert.deepEqual(
    await read("select amount_cents,cancelled_by,cancel_reason from snoop_expenses"),
    [{ amount_cents: 125, cancelled_by: uid(1), cancel_reason: "Duplicado" }],
  );
});

test("cash sessions capture fees only when open and keep identity, history and retries immutable", async (t) => {
  const { actor, call, open, read } = await fixture(t);
  const fee = (n, request) =>
    call(n, "(record_membership_receipt($1,$2,500,'cash','Cuota',$3)).id", [
      club,
      member,
      uid(request),
    ]);
  const first = await fee(1, 930);
  await open();
  assert.equal(await fee(1, 930), first);
  await assert.rejects(fee(2, 931), (e) => e.code === "42501");
  await assert.rejects(fee(4, 931), (e) => e.code === "42501");
  const second = await fee(1, 931);
  await assert.rejects(
    actor(1, "update cash_sessions set id=$1 where id=$2", [uid(902), session]),
    /immutable/,
  );
  await assert.rejects(
    actor(1, "update cash_sessions set closing_cash_cents=500 where id=$1", [session]),
    /open drawer/,
  );
  await assert.rejects(
    actor(1, "update cash_sessions set status='closed' where id=$1", [session]),
    /Missing closing/,
  );
  assert.deepEqual(
    await actor(
      3,
      "update cash_sessions set status='closed', closing_cash_cents=1 where id=$1 returning id",
      [session],
    ),
    [],
  );
  await actor(
    1,
    "update cash_sessions set status='closed', closing_cash_cents=1500, closed_by=$2 where id=$1",
    [session, uid(3)],
  );
  assert.equal(await fee(1, 931), second);
  const third = await fee(1, 932);
  assert.deepEqual(
    await read(
      "select id,session_captured,cash_session_id from membership_receipts order by request_id",
    ),
    [
      { id: first, session_captured: true, cash_session_id: null },
      { id: second, session_captured: true, cash_session_id: session },
      { id: third, session_captured: true, cash_session_id: null },
    ],
  );
  assert.deepEqual(
    await read(
      "select s.closed_by,s.closing_cash_cents,sum(r.amount_cents)::int as assigned from cash_sessions s join membership_receipts r on r.cash_session_id=s.id group by s.id",
    ),
    [{ closed_by: uid(1), closing_cash_cents: 1500, assigned: 500 }],
  );
});
