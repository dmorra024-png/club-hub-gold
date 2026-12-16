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
    END $preflight$;`,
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
    `DO $verify$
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
