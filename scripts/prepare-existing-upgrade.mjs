// A transaction for a disposable copy of the existing installation only.
// There is deliberately no DB client, target URL, deployment or commit option.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const deltas = [
  "20261216065227_snoop_member_safety",
  "20261216065235_accounting_integrity",
  "20261216065708_snoop_member_import",
  "20261216070746_stock_precision_and_ledger_scope",
  "20261216072102_cash_session_consistency",
  "20261216072514_release_access_and_email_integrity",
  "20261216072641_wallet_member_lock_order",
  "20261216073214_socio_verified_invitation",
  "20261216074141_current_socio_access",
].map((id) => "supabase/migrations/" + id + ".sql");

const hash = (data) => createHash("sha256").update(data).digest("hex");

export async function rehearsal() {
  // Inside the disposable transaction compare exact original column values,
  // including duplicates. New columns may be added, never substituted for old ones.
  const sources = [];
  const sql = [
    "-- SNOOP existing installation. Isolated PostgreSQL copy only. Always roll back.",
    "BEGIN;",
    "SET LOCAL lock_timeout='3s';",
    "SET LOCAL statement_timeout='60s';",
    `DO $preflight$
    BEGIN
      IF current_setting('snoop.isolated_rehearsal',true) IS DISTINCT FROM 'yes'
         OR to_regclass('public.socio_member_cards') IS NULL
         OR to_regclass('public.snoop_voice_session') IS NULL
         OR to_regprocedure('public.socio_issue_member_claim_from_auth(uuid,uuid,text)') IS NULL
         OR to_regprocedure('public.create_order_with_items_and_payment(uuid,text,jsonb,text)') IS NULL
         OR to_regnamespace('snoop_private') IS NOT NULL THEN
        RAISE EXCEPTION 'STOP SNOOP: unexpected baseline or missing isolated rehearsal flag';
      END IF;
      IF EXISTS (SELECT FROM public.socio_member_claim_challenges
                 WHERE consumed_at IS NULL AND revoked_at IS NULL AND expires_at>statement_timestamp()) THEN
        RAISE EXCEPTION 'STOP SNOOP: pending invitations, wait for expiry';
      END IF;
    END $preflight$;
    CREATE TEMP TABLE snoop_member_sequence ON COMMIT DROP AS
      SELECT last_value,is_called FROM public.member_number_seq;
    CREATE TEMP TABLE snoop_original_tables ON COMMIT DROP AS
      SELECT c.oid AS rel, format('%I.%I',n.nspname,c.relname) AS target,
        string_agg(quote_ident(a.attname),',' ORDER BY a.attnum) AS cols
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','auth','storage')
      GROUP BY c.oid,n.nspname,c.relname;
    CREATE TEMP TABLE snoop_original_rows(rel oid, r jsonb) ON COMMIT DROP;
    DO $capture$
    DECLARE item record;
    BEGIN
      FOR item IN SELECT * FROM snoop_original_tables ORDER BY rel LOOP
        EXECUTE format('INSERT INTO pg_temp.snoop_original_rows SELECT $1,to_jsonb(x)
          FROM (SELECT %s FROM %s) x',item.cols,item.target) USING item.rel;
      END LOOP;
    END $capture$;
    CREATE INDEX ON snoop_original_rows(rel);`,
  ];
  for (const file of deltas) {
    const source = await readFile(file, "utf8");
    // Only the nine reviewed files with exactly one outer transaction each.
    const match = /^(?:--[^\n]*\n|\s)*begin;\s*([\s\S]+?)\s*commit;\s*$/i.exec(source);
    assert(match, file + " has unexpected transaction boundaries");
    assert.doesNotMatch(
      match[1],
      /\b(?:begin|end transaction|commit|rollback)\s*;|^\s*(?:drop|truncate)\s|\bdrop\s+column\b|^\s*\\/im,
      file,
    );
    sources.push({ file, sha256: hash(source) });
    sql.push("-- " + file, match[1]);
  }
  sql.push(
    `DO $compare$
    DECLARE item record; changed boolean;
    BEGIN
      IF EXISTS(SELECT FROM pg_temp.snoop_member_sequence s,public.member_number_seq m
          WHERE (s.last_value,s.is_called) IS DISTINCT FROM (m.last_value,m.is_called)) THEN
        RAISE EXCEPTION 'STOP SNOOP: member sequence changed';
      END IF;
      FOR item IN SELECT * FROM snoop_original_tables ORDER BY rel LOOP
        EXECUTE format('WITH old_rows AS (SELECT r FROM pg_temp.snoop_original_rows WHERE rel=$1),
          new_rows AS (SELECT to_jsonb(x) AS r FROM (SELECT %s FROM %s) x)
          SELECT EXISTS((TABLE old_rows EXCEPT ALL TABLE new_rows)
            UNION ALL (TABLE new_rows EXCEPT ALL TABLE old_rows))',item.cols,item.target)
          INTO changed USING item.rel;
        IF changed THEN
          RAISE EXCEPTION 'STOP SNOOP: original data changed in %',item.target;
        END IF;
      END LOOP;
    END $compare$;
    DO $verify$
    BEGIN
      IF to_regprocedure('public.snoop_member_import(text,uuid,uuid,jsonb)') IS NULL
        OR to_regprocedure('public.snoop_access_totals()') IS NULL
        OR NOT has_function_privilege('authenticated','public.socio_issue_member_claim_from_auth(uuid,uuid,text)','execute')
        OR has_function_privilege('anon','public.socio_issue_member_claim_from_auth(uuid,uuid,text)','execute')
        OR has_function_privilege('authenticated','public.create_order_with_items_and_payment(uuid,text,jsonb,text)','execute')
        OR NOT has_function_privilege('authenticated','public.create_order_with_items_and_payment(uuid,text,jsonb,text,uuid)','execute')
        OR EXISTS(SELECT FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'snoop_private'::regnamespace)
                  AND relkind IN ('r','p') AND NOT relrowsecurity) THEN
          RAISE EXCEPTION 'STOP SNOOP: invitation, order, access or isolation contract failed';
      END IF;
    END $verify$;`,
    "ROLLBACK;",
    "",
  );
  const text = sql.join("\n");
  return { text, sources, sha256: hash(text) };
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = ".sandbox/upgrade-check";
  const { text, ...manifest } = await rehearsal();
  await mkdir(folder, { recursive: true });
  await writeFile(folder + "/existing-rehearsal.sql", text);
  await writeFile(folder + "/existing-manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  console.log("Prepared rollback-only rehearsal", manifest.sources.length, manifest.sha256);
}
