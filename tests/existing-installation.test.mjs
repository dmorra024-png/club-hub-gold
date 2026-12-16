import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { accountingFixtureSql, accountingSeedSql, gramLine } from "./helpers/accounting-db.mjs";
import { releaseSchemaFiles } from "./helpers/release-db.mjs";
import { uid } from "./helpers/separation-db.mjs";
import { deltas, rehearsal } from "../scripts/prepare-existing-upgrade.mjs";

// A populated installation with the legacy card trigger and the same public
// RPC signature as the pilot. Only synthetic values can reach this database.
test("existing SNOOP preserves rows, dependencies, grants and balances across the nine deltas", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const baseline = releaseSchemaFiles.filter((file) => !deltas.includes(file));
  assert.deepEqual(releaseSchemaFiles.filter((file) => !baseline.includes(file)).sort(), deltas);
  baseline.push("apps/socio/schema/WALLET_FUTURE_MEMBERS_AUTO_SYNC.sql");
  const rows = async (sql) => (await db.query(sql)).rows;
  await db.exec(await accountingFixtureSql(baseline));
  await db.exec(`
    CREATE FUNCTION public.socio_issue_member_claim_from_auth(p_club_id uuid,p_member_id uuid,p_code text)
      RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT false $$;
    REVOKE ALL ON FUNCTION public.socio_issue_member_claim_from_auth(uuid,uuid,text) FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION public.socio_issue_member_claim_from_auth(uuid,uuid,text) TO authenticated;
    CREATE TEMP VIEW existing_dependency AS
      SELECT public.socio_issue_member_claim_from_auth(null,null,null) AS result;
    ${accountingSeedSql}
    INSERT INTO public.socio_club_wallet_settings(club_id,enabled) VALUES('${uid(101)}',true)
      ON CONFLICT(club_id) DO UPDATE SET enabled=true;
    UPDATE public.members SET expires_at=current_date+100 WHERE id='${uid(501)}';
    INSERT INTO storage.objects(bucket_id,name) VALUES ('private','synthetic-proof');
    SELECT set_config('request.jwt.claim.sub','${uid(1)}',true);
    INSERT INTO public.cash_sessions(id,club_id,user_id,opening_cash_cents)
      VALUES ('${uid(601)}','${uid(101)}','${uid(1)}',1200);
    UPDATE public.socio_club_wallet_settings SET enabled=false WHERE club_id='${uid(101)}';
    SELECT public.create_order_with_items_and_payment('${uid(501)}',null,'${JSON.stringify([gramLine])}','cash');
    UPDATE public.cash_sessions SET status='closed', closing_cash_cents=2700 WHERE id='${uid(601)}';
    INSERT INTO public.cash_sessions(id,club_id,user_id,opening_cash_cents)
      VALUES ('${uid(602)}','${uid(101)}','${uid(1)}',2700);
    UPDATE public.socio_club_wallet_settings SET enabled=true WHERE club_id='${uid(101)}';
    SELECT public.socio_wallet_topup_with_method('${uid(101)}','${uid(501)}','${uid(602)}','${uid(603)}',5421,'cash');
    SELECT public.snoop_transfer_stock('${uid(301)}',1.125,'dispensario','almacen','${uid(604)}');
  `);
  await db.exec(`insert into public.club_member_field_config(club_id,field_key,visible,required)
    values('${uid(101)}','avalador',true,true)`);
  const original = await rows(`select tablename from pg_tables
    where schemaname='public' order by tablename`);
  const snapshot = async () => {
    const data = {};
    for (const { tablename } of original) {
      data[tablename] = (
        await rows(`select to_jsonb(d) as r from public."${tablename}" d order by to_jsonb(d)`)
      ).map((row) => row.r);
    }
    data.storage = await rows("select * from storage.objects order by id");
    data.auth = await rows("select * from auth.users order by id");
    data.sequence = await rows("select last_value,is_called from public.member_number_seq");
    return data;
  };
  const id = () =>
    rows(`select 'public.socio_issue_member_claim_from_auth(uuid,uuid,text)'::regprocedure::oid as issuer,
    (select oid from pg_trigger where tgname='socio_wallet_member_auto_sync' and tgrelid='public.members'::regclass) as sync`);
  const before = await snapshot();
  for (const table of ["orders","order_items","socio_wallet_ledger","snoop_stock_transfers",
    "products","stock_movements","snoop_stock_locations","storage"]) assert.ok(before[table].length, table);
  assert.deepEqual(before.cash_sessions.map(r => r.status).sort(), ["closed","open"]);
  const originalIds = await id();
  assert.equal(before.socio_wallet_accounts[0].balance_cents, 5421);
  const { text } = await rehearsal();
  await assert.rejects(db.exec(text), /STOP SNOOP: unexpected baseline/);
  await db.exec("rollback; set snoop.isolated_rehearsal='yes';");
  await db.exec(`insert into public.socio_member_claim_challenges(club_id,member_id,code_sha256,issued_by,expires_at)
    values('${uid(101)}','${uid(501)}',sha256('synthetic'::bytea),'${uid(1)}',now()+interval '10 minutes')`);
  await assert.rejects(db.exec(text), /STOP SNOOP: pending invitations/);
  await db.exec("rollback; update public.socio_member_claim_challenges set revoked_at=now()");
  const old = await snapshot();
  // Deliberate corruption in this in-memory database must fail before rollback.
  for (const [table, statement] of [
    ["cash_sessions", `SELECT set_config('request.jwt.claim.sub','${uid(1)}',true);
      UPDATE public.cash_sessions SET status='closed', closing_cash_cents=2701 WHERE status='open'`],
    ["socio_wallet_accounts", "UPDATE public.socio_wallet_accounts SET balance_cents=5420"],
    ["objects", "DELETE FROM storage.objects"],
    ["products", "UPDATE public.products SET name='changed'"],
  ]) {
    const corrupted = text.replace("DO $compare$", () => statement + "; DO $compare$");
    await assert.rejects(db.exec(corrupted), new RegExp("original data changed in .*" + table));
    await db.exec("rollback");
    assert.deepEqual(await snapshot(), old);
  }
  await db.exec(text);
  assert.deepEqual(await snapshot(), old);
  assert.deepEqual(await id(), originalIds);
  assert.deepEqual(await rows("select to_regnamespace('snoop_private') is null as rolled_back"), [
    { rolled_back: true },
  ]);

  for (const file of deltas) await db.exec(await readFile(file, "utf8"));
  const upgraded = await snapshot();
  for (const [table, records] of Object.entries(old)) {
    const columns = Object.keys(records[0] ?? {}).sort();
    const canonical = (list) =>
      list
        .map((r) =>
          JSON.stringify(
            columns.map((key) => {
              assert(Object.hasOwn(r, key), table + "." + key);
              return r[key];
            }),
          ),
        )
        .sort();
    assert.deepEqual(canonical(upgraded[table]), canonical(records), table);
  }
  assert.deepEqual(await id(), originalIds);
  assert.deepEqual(
    await rows(`select has_function_privilege('anon',p.oid,'execute') as anonymous,
    has_function_privilege('authenticated',p.oid,'execute') as staff,p.prosecdef as definer
    from pg_proc p where p.oid='public.socio_issue_member_claim_from_auth(uuid,uuid,text)'::regprocedure`),
    [{ anonymous: false, staff: true, definer: false }],
  );
  await db.exec(`update members set expires_at=current_date+200 where id='${uid(501)}'`);
  assert.deepEqual(await rows("select balance_cents::int as cents from socio_wallet_accounts"), [
    { cents: 5421 },
  ]);
  assert.equal((await rows("select * from socio_wallet_ledger")).length, 1);
  const ready = async (id) => (await rows(`select snoop_private.member_ready(m) as ok
    from public.members m where id='${uid(id)}'`))[0].ok;
  assert.equal(await ready(501), true, "existing active member retains access");
  await db.exec(`update public.members set expires_at=current_date-1 where id='${uid(501)}'`);
  assert.equal(await ready(501), false, "expired membership still blocked");
  await db.exec(`update public.members set expires_at=current_date+100 where id='${uid(501)}'`);
  assert.equal(await ready(501), true);
  await db.exec(`insert into public.members(id,club_id,first_name,last_name,birth_date,dni_number,
    expires_at,dni_photo_path,signature_path,contract_signed_at,contract_version,sponsor_legacy)
    values('${uid(555)}','${uid(101)}','Nuevo','Prueba','1991-04-04','SYNTHETIC-C',
      current_date+100,'dni-c','signature-c',now(),'synthetic',true);
    update public.members set sponsor_legacy=true where id='${uid(555)}'`);
  assert.equal(await ready(555), false, "new members cannot claim the exception");
  assert.deepEqual(await rows(`select sponsor_legacy from public.members where id='${uid(555)}'`),
    [{sponsor_legacy:false}]);
});
