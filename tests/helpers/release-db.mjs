import { PGlite } from "@electric-sql/pglite";
import {
  accountingFixtureSql,
  accountingSchemaFiles,
  accountingSeedSql,
} from "./accounting-db.mjs";

// A disposable new club database. Do not run these bootstrap scripts against a live project.
export const releaseSchemaFiles = [
  ...accountingSchemaFiles,
  "supabase/migrations/20261117190000_voice_usage_budget.sql",
  "docs/sql/SNOOP_AVALADOR_PILOT.sql",
  "docs/sql/SNOOP_VOICE_EXECUTION_REVIEW_ONLY.sql",
  "supabase/migrations/20261127125000_snoop_voice_member_accent_search.sql",
  "docs/sql/SNOOP_MEMBER_MAIL_PROPOSED.sql",
  "docs/sql/SNOOP_INFORMATION_ARCHIVE_PROPOSED.sql",
  "apps/socio/schema/CLAIM_RPCS_REVIEW_ONLY.sql",
  "apps/socio/schema/CARD_SYNC_REVIEW_ONLY.sql",
  "apps/socio/schema/SCANNER_RPC_REVIEW_ONLY.sql",
  "tests/fixtures/snoop-club-themes.owner.sql",
  "supabase/migrations/20261216065227_snoop_member_safety.sql",
  "supabase/migrations/20261216065708_snoop_member_import.sql",
  "supabase/migrations/20261216072514_release_access_and_email_integrity.sql",
  "supabase/migrations/20261216073214_socio_verified_invitation.sql",
  "supabase/migrations/20261216074141_current_socio_access.sql",
];

export async function releaseDatabase() {
  const db = new PGlite();
  try {
    await db.exec(await accountingFixtureSql(releaseSchemaFiles));
    // The local harness implements the single digest used by the nonce store.
    await db.exec(`CREATE FUNCTION extensions.digest(text,text) RETURNS bytea LANGUAGE sql AS
      $$ SELECT sha256(convert_to($1,'UTF8')) WHERE $2='sha256' $$;`);
    await db.exec(accountingSeedSql);
    return db;
  } catch (error) {
    await db.close();
    throw new Error(
      [error.message, error.detail, error.where, error.hint].filter(Boolean).join(" · "),
    );
  }
}
