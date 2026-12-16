// Build an ordered SQL review file for a brand new, empty staging project.
// No target URL, secrets, database client, synthetic roles, test users or writes.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { releaseSchemaFiles } from "../tests/helpers/release-db.mjs";

const output = ".sandbox/release-db";
await mkdir(output, { recursive: true });
const inputs = ["docs/sql/SNOOP_PILOT_INITIALIZE.sql", ...releaseSchemaFiles];
assert.equal(new Set(inputs).size, inputs.length);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const parts = [];
const manifest = [];
for (const file of inputs) {
  const sql = await readFile(file, "utf8");
  assert(sql.trim() && !file.includes("ISOLATED_TEST") && !file.includes("bootstrap"));
  if (!parts.length) {
    // Preserve the owner's empty-project check before any DDL.
    assert.match(sql, /STOP SNOOP: progetto non vuoto/);
  }
  manifest.push({ file, sha256: sha256(sql) });
  parts.push("-- " + file + "\n" + sql + "\n");
}
parts.splice(1, 0, "CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;\n");
const assembled = [
  "-- STAGING REVIEW ONLY. Requires an empty Supabase project with Auth and Storage.",
  "-- Enable stop-on-error in your SQL client. Scripts have separate transaction boundaries.",
  "-- Never run this bootstrap on an existing installation.",
  ...parts,
].join("\n");
await writeFile(output + "/SNOOP_EMPTY_STAGING.sql", assembled);
await writeFile(
  output + "/manifest.json",
  JSON.stringify({ sha256: sha256(assembled), inputs: manifest }, null, 2) + "\n",
);
console.log("Prepared", inputs.length, "ordered SQL sources for review in", output);
