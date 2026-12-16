import { gramLine } from "./helpers/accounting-db.mjs";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { releaseDatabase } from "./helpers/release-db.mjs";
import { uid } from "./helpers/separation-db.mjs";

let db;
const club = uid(101),
  member = uid(501);
const row = {
  first_name: "Ana",
  last_name: "Díaz",
  dni_number: "AA-001",
  birth_date: "1998-06-14",
  expires_at: "2099-12-30",
};
before(async () => {
  db = await releaseDatabase();
});
after(async () => {
  await db?.close();
});
const actor = (n, sql, args = []) =>
  db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid(n)]);
    return (await tx.query(sql, args)).rows;
  });
const call = async (n, sql, params) =>
  (await actor(n, "select " + sql + " as result", params))[0].result;
const batch = (action, num, rows, user = 1, c = club) =>
  call(user, "public.snoop_member_import($1,$2,$3,$4)", [
    action,
    c,
    uid(num),
    rows ? JSON.stringify(rows) : null,
  ]);
const scan = (id, req, dni = "synthetic-a", actor = 1) =>
  call(actor, "public.snoop_record_access($1,$2,$3)", [id, uid(req), dni]);

test("registration and edits enforce calendar age, document uniqueness and club isolation", async () => {
  for (const date of ["1900-01-01", "infinity", "-infinity", null, "2024-01-01", "2023-02-29"]) {
    await assert.rejects(actor(1, "update members set birth_date=$1 where id=$2", [date, member]), {
      code: /^(23514|22008)$/,
    });
    await assert.rejects(
      actor(
        1,
        "insert into members(club_id,first_name,last_name,birth_date,dni_number,expires_at) values($1,'A','B',$2,'X1',current_date+1)",
        [club, date],
      ),
      { code: /^(23514|22008)$/ },
    );
  }
  assert.equal((await actor(2, "select * from members where id=$1", [member])).length, 0);
  assert.equal((await actor(4, "select * from members")).length, 0);
  await assert.rejects(
    actor(
      1,
      "insert into members(club_id,first_name,last_name,birth_date,dni_number,expires_at) values($1,'A','B','1999-02-01',' synthetic . a ',current_date+1)",
      [club],
    ),
    { code: "23505" },
  );
  await assert.rejects(actor(1, "update members set club_id=$1 where id=$2", [uid(102), member]), {
    code: "42501",
  });
});

test("registration works with the released fee signature and a retry is charged once", async () => {
  const plan = uid(803),
    key = uid(804);
  await db.query(
    "insert into membership_plans(id,club_id,name,price_cents,duration_days) values($1,$2,'Trial',1900,30)",
    [plan, club],
  );
  const signup = (price, date) =>
    call(1, "snoop_register_member_with_avalador($1,$2,'cash',$3,$4)", [
      JSON.stringify({ ...row, id: key, club_id: club, dni_number: "FEE-001", birth_date: date }),
      plan,
      key,
      price,
    ]);
  await assert.rejects(signup(2000, row.birth_date), /cuota ha cambiado/);
  await assert.rejects(signup(1900, "1900-01-01"), /nacimiento/);
  assert.equal(await signup(1900, row.birth_date), key);
  assert.equal(await signup(1900, row.birth_date), key);
  assert.deepEqual(
    await actor(1, "select amount_cents from membership_receipts where member_id=$1", [key]),
    [{ amount_cents: 1900 }],
  );
  await assert.rejects(scan(key, 831, "fee001"), { code: "23514" });
  const [old] = await actor(1, "select expires_at::text from members where id=$1", [key]);
  const renew = (req) =>
    call(1, "confirm_membership_with_receipt($1,$2,'cash',$3,true,$4,1900)", [
      JSON.stringify({ id: key }),
      plan,
      uid(req),
      old.expires_at,
    ]);
  assert.equal(await renew(805), key);
  assert.equal(await renew(805), key);
  await assert.rejects(renew(806), { code: "40001" });
  assert.equal(
    (await actor(1, "select * from membership_receipts where member_id=$1", [key])).length,
    2,
  );
});

test("imports are scoped, atomic, replayable and undo only untouched batches", async () => {
  for (const birth_date of ["1900-01-01", "2021-01-01", "2024-02-31", "", null]) {
    await assert.rejects(batch("import", 801, [row, { ...row, dni_number: "BB002", birth_date }]), {
      code: /^(23514|22023|22008)$/,
    });
  }
  await assert.rejects(batch("import", 801, [{ ...row, expires_at: "2020-01-01" }]), {
    code: "22023",
  });
  await assert.rejects(batch("import", 801, [row, { ...row, dni_number: "aa 001" }]), {
    code: "23505",
  });
  await assert.rejects(batch("import", 801, [row], 2), { code: "42501" });
  await assert.rejects(batch("import", 801, [row], 4), { code: "42501" });
  assert.deepEqual(await batch("check", 801, ["aa001", "syntheticA", "syntheticB"]), [
    "syntheticA",
  ]);
  const receipt = { request_id: uid(801), inserted: 1 };
  assert.deepEqual(await batch("import", 801, [row]), receipt);
  assert.deepEqual(await batch("import", 801, [row]), receipt);
  assert.equal((await batch("history", 801))[0].quantity, 1);
  await assert.rejects(batch("undo", 801, null, 3), { code: "42501" });
  await assert.rejects(batch("undo", 801, null, 2), { code: "42501" });
  assert.deepEqual(await batch("undo", 801), { request_id: uid(801), undone: 1 });
  assert.equal((await batch("undo", 801)).undone, 1);
  assert.deepEqual(await batch("check", 801, ["aa001"]), []);
  await assert.rejects(batch("import", 801, [row]), { code: "23505" });
  await batch("import", 802, [row, { ...row, dni_number: "BB002" }]);
  const [{ id }] = await actor(
    1,
    "update members set city='Madrid' where dni_number='AA001' returning id",
  );
  await assert.rejects(batch("undo", 802), { code: "23514" });
  assert.equal((await batch("check", 802, ["aa001", "BB002"])).length, 2);
  await assert.rejects(
    actor(1, "update members set registration_pending=false where id=$1", [id]),
    { code: "42501" },
  );
  await assert.rejects(scan(id, 820, "AA001"), { code: "23514" });
  await assert.rejects(
    actor(1, "insert into orders(member_id,club_id) values($1,$2)", [id, club]),
    { code: "42501" },
  );
  await assert.rejects(
    call(1, "create_order_with_items_and_payment($1,null,$2,'cash',$3)", [
      id,
      JSON.stringify([gramLine]),
      uid(880),
    ]),
    /mayoría de edad/,
  );
  const review = () =>
    call(1, "snoop_confirm_import($1,$2,$3,'version1')", [id, row.birth_date, row.dni_number]);
  await assert.rejects(review(), /documento o la firma/);
  for (const file of ["dni.jpg", "signature.png"])
    await db.query("insert into storage.objects(bucket_id,name) values('snoop-docs',$1)", [
      `clubs/${club}/members/${id}/${file}`,
    ]);
  await db.query(
    "insert into club_member_field_config(club_id,field_key,visible,required) values($1,'avalador',true,true)",
    [club],
  );
  await assert.rejects(review(), /requiere un socio avalador/);
  const sponsored = (number) =>
    call(1, "snoop_confirm_import($1,$2,$3,'version1',$4)", [
      id,
      row.birth_date,
      row.dni_number,
      number,
    ]);
  await assert.rejects(sponsored("0009999"), /vigencia del avalador/);
  assert.equal(await sponsored("0000001"), id);
  await db.query("delete from club_member_field_config where club_id=$1 and field_key='avalador'", [
    club,
  ]);
  assert.equal((await scan(id, 821, row.dni_number)).direction, "in");
});

test("manual and signed access verify scope, evidence, status and stable receipts", async () => {
  await assert.rejects(
    actor(1, "insert into check_ins(club_id,member_id,direction) values($1,$2,'in')", [
      club,
      member,
    ]),
    { code: "42501" },
  );
  await assert.rejects(scan(member, 811, "bad"), { code: "23514" });
  await assert.rejects(scan(member, 811, "synthetic-a", 2), { code: "23514" });
  await assert.rejects(scan(member, 811, "synthetic-a", 4), { code: "42501" });
  await db.query("update clubs set access_control_enabled=false where id=$1", [club]);
  await assert.rejects(scan(member, 811), { code: "42501" });
  await db.query("update clubs set access_control_enabled=true where id=$1", [club]);
  await db.query("update members set expires_at=current_date-1 where id=$1", [member]);
  await assert.rejects(scan(member, 811), { code: "23514" });
  await db.query("update members set expires_at=current_date+30 where id=$1", [member]);
  const result = await scan(member, 811);
  assert.equal(result.direction, "in");
  assert.deepEqual(await scan(member, 811), result);
  await assert.rejects(scan(member, 812), { code: "23505" });
  const totals = await call(1, "snoop_access_totals()");
  assert.equal(totals.inside, totals.entries);
  // An eligible member has a usable card even with Monedero off.
  // Require the real provisioning trigger to have created it before scanning.
  assert.deepEqual(
    (
      await db.query(
        `select c.active,c.wallet_enabled,c.revoked_at,m.member_number=c.member_number as same_number,
         exists(select from socio_wallet_accounts where club_id=c.club_id and member_id=c.member_id) as account
       from socio_member_cards c join members m on m.id=c.member_id and m.club_id=c.club_id
       where c.club_id=$1 and c.member_id=$2`,
        [club, member],
      )
    ).rows,
    [{ active: true, wallet_enabled: false, revoked_at: null, same_number: true, account: false }],
  );
  const nonce = () =>
    call(1, "socio_staff_consume_qr($1,$2,'synthetic-scanner-00001')", [club, member]);
  assert.equal(await nonce(), true);
  assert.equal(await nonce(), false);
  await db.query("update socio_member_cards set revoked_at=now() where member_id=$1", [member]);
  assert.equal(await nonce(), false);
  await assert.rejects(
    actor(1, "insert into orders(member_id,club_id) values($1,$2)", [member, club]),
    { code: "42501" },
  );
  await assert.rejects(
    call(1, "create_order_with_items_and_payment($1,null,$2,'cash',$3)", [
      member,
      JSON.stringify([gramLine]),
      uid(880),
    ]),
    /mayoría de edad/,
  );
});

test("staff profile edits cannot forge membership, evidence or enrollment", async () => {
  for (const assignment of [
    "expires_at=current_date+7",
    "signature_path='invalid'",
    "member_number='0004312'",
  ]) {
    await assert.rejects(actor(1, "update members set " + assignment + " where id=$1", [member]), {
      code: "42501",
    });
  }
  await assert.rejects(
    actor(
      1,
      "insert into members(club_id,first_name,last_name,birth_date,dni_number,expires_at) values($1,'A','B','1999-02-01','NEW999',current_date+90)",
      [club],
    ),
    { code: "42501" },
  );
});

test("email suppression consumes the link atomically, is restricted and preserves evidence", async () => {
  await db.exec(
    "insert into email_unsubscribe_tokens(token,email) values ('synthetic','Email@example.test'), ('again','again@example.test')",
  );
  await assert.rejects(call(1, "snoop_unsubscribe('synthetic')"), { code: "42501" });
  const run = (token) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      return (await tx.query("select public.snoop_unsubscribe($1) as result", [token])).rows[0]
        .result;
    });
  assert.equal((await run("other")).reason, "invalid");
  await db.exec(
    "alter table suppressed_emails add constraint simulate_unavailable check (email <> 'email@example.test')",
  );
  await assert.rejects(run("synthetic"), { code: "23514" });
  assert.equal(
    (await db.query("select used_at from email_unsubscribe_tokens where token='synthetic'")).rows[0]
      .used_at,
    null,
  );
  await db.exec("alter table suppressed_emails drop constraint simulate_unavailable");
  assert.deepEqual(await run("synthetic"), { success: true });
  assert.equal((await run("synthetic")).reason, "already_unsubscribed");
  await db.exec(
    "insert into suppressed_emails(email,reason) values ('again@example.test','bounce')",
  );
  assert.deepEqual(await run("again"), { success: true });
  assert.equal(
    (await db.query("select reason from suppressed_emails where email='again@example.test'"))
      .rows[0].reason,
    "bounce",
  );
});

test("Socio invitation binds verified identity to the right club and cannot be replayed", async () => {
  const email = "invitee@example.test",
    id = uid(915);
  await db.query(
    "insert into auth.users(id,email) values($1,$2),($3,'other-account@example.test')",
    [uid(916), email, uid(917)],
  );
  await db.query(
    "insert into members(id,club_id,first_name,last_name,email,birth_date,dni_number,expires_at,dni_photo_path,signature_path,contract_signed_at,contract_version) values($1,$2,'Invitada','Prueba',$3,'1990-04-04','CLAIM1','2099-12-30','doc','sig',now(),'test')",
    [id, club, email],
  );
  const issue = (code, user = 1) =>
    call(user, "socio_issue_member_claim_from_auth($1,$2,$3)", [club, id, code]);
  const verify = (code, user = 916) => call(user, "socio_claim_verified_invitation($1)", [code]);
  await assert.rejects(issue("034512", 2), { code: "42501" });
  await assert.rejects(issue("034512", 4), { code: "42501" });
  assert.equal(await issue("034512"), true);
  assert.equal(await verify("034512"), false);
  await db.exec("update auth.users set email_confirmed_at=now()");
  assert.equal(await verify("034512", 917), false);
  assert.equal(await verify("034512", 1), false);
  assert.equal(await verify("000000"), false);
  await db.exec("update snoop_private.socio_invitations set issued_at=now()-interval '11 minutes'");
  assert.equal(await verify("034512"), false);
  assert.equal(await issue("123456"), true);
  assert.equal(await issue("654321"), true);
  assert.equal(await verify("123456"), false);
  assert.equal(await verify("654321"), true);
  assert.equal(await verify("654321"), false);
  assert.equal(
    (await actor(916, "select * from socio_member_cards where member_id=$1", [id])).length,
    1,
  );
  assert.deepEqual(
    await actor(917, "select * from socio_member_cards where member_id=$1", [id]),
    [],
  );
  await db.query(
    "insert into socio_wallet_accounts(club_id,member_id,balance_cents) values($1,$2,500)",
    [club, id],
  );
  await db.query(
    "insert into socio_club_wallet_settings(club_id,enabled) values($1,true) on conflict(club_id) do update set enabled=true",
    [club],
  );
  await db.query("update socio_member_cards set wallet_enabled=true where member_id=$1", [id]);
  const count = async (table) =>
    (await actor(916, "select * from " + table + " where member_id=$1", [id])).length;
  assert.equal(await count("socio_wallet_accounts"), 1);
  for (const [block, restore] of [
    [
      "update members set expires_at=current_date-1 where id=$1",
      "update members set expires_at=current_date+10 where id=$1",
    ],
    [
      "update members set email='new@example.test' where id=$1",
      "update members set email='invitee@example.test' where id=$1",
    ],
    [
      "update members set registration_pending=true where id=$1",
      "update members set registration_pending=false where id=$1",
    ],
  ]) {
    await db.query(block, [id]);
    assert.equal(await count("socio_member_cards"), 0);
    assert.equal(await count("socio_wallet_accounts"), 0);
    await db.query(restore, [id]);
    assert.equal(await count("socio_member_cards"), 1);
  }
  await db.query("update clubs set subscription_expires_at=now()-interval '1 day' where id=$1", [
    club,
  ]);
  assert.equal(await count("socio_member_cards"), 0);
  await db.query("update clubs set subscription_expires_at=null where id=$1", [club]);
  await db.query("update socio_member_cards set revoked_at=now() where member_id=$1", [id]);
  assert.equal(await count("socio_member_cards"), 0);
  assert.equal(await issue("000001"), false);
});

test("club wallet activation provisions later members without creating income or restoring revoked access", async () => {
  const id = uid(928);
  await db.query(
    "insert into socio_club_wallet_settings(club_id,enabled) values($1,true) on conflict(club_id) do update set enabled=true",
    [club],
  );
  await db.query(
    "insert into members(id,club_id,first_name,last_name,birth_date,dni_number,expires_at,dni_photo_path,signature_path,contract_signed_at,contract_version) values($1,$2,'Nuevo','Socio','1990-04-04','FUTURE2',current_date+10,'doc','sig',now(),'test')",
    [id, club],
  );
  const status = async () =>
    (
      await db.query(
        "select balance_cents::int as cents, wallet_enabled as enabled, revoked_at is null as current from socio_wallet_accounts join socio_member_cards using(club_id,member_id) where member_id=$1",
        [id],
      )
    ).rows[0];
  assert.deepEqual(await status(), { cents: 0, enabled: true, current: true });
  await db.query("update socio_wallet_accounts set balance_cents=750 where member_id=$1", [id]);
  await db.query("update members set expires_at=current_date+30 where id=$1", [id]);
  assert.equal((await status()).cents, 750);
  await db.query(
    "update socio_member_cards set revoked_at=now(),wallet_enabled=false where member_id=$1",
    [id],
  );
  await db.query("update members set expires_at=current_date+60 where id=$1", [id]);
  assert.deepEqual(await status(), { cents: 750, enabled: false, current: false });
  assert.deepEqual(
    (await db.query("select * from socio_wallet_ledger where member_id=$1", [id])).rows,
    [],
  );
});
