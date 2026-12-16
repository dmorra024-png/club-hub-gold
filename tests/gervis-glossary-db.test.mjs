import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { releaseDatabase } from "./helpers/release-db.mjs";
import { uid } from "./helpers/separation-db.mjs";

test("GERVIS glossary authorization, correction, erasure and club isolation on the release schema", async (t) => {
  const db = await releaseDatabase();
  t.after(() => db.close());
  const sql = await readFile("docs/sql/SNOOP_GERVIS_GLOSSARY_REVIEW_ONLY.sql", "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const query = (actor, text, params = []) =>
    db.transaction(async (tx) => {
      await tx.exec("SET LOCAL ROLE " + (actor ? "authenticated" : "anon"));
      if (actor) await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid(actor)]);
      return tx.query(text, params);
    });
  const select = "select phrase,meaning from public.gervis_learning";
  const put = (actor, club, phrase, meaning, by = actor) =>
    query(
      actor,
      `insert into public.gervis_learning(club_id,kind,phrase,meaning,approved_by)
 values ($1,'pronunciation',$2,$3,$4) on conflict(club_id,kind,phrase) do update set meaning=excluded.meaning,approved_by=excluded.approved_by`,
      [uid(club), phrase, meaning, uid(by)],
    );
  await put(1, 101, "Caja", "Kaja");
  await put(1, 101, "Caja", "Caha");
  await put(2, 102, "Caja", "Cash");
  assert.deepEqual((await query(1, select)).rows, [{ phrase: "Caja", meaning: "Caha" }]);
  assert.deepEqual((await query(2, select)).rows, [{ phrase: "Caja", meaning: "Cash" }]);
  await assert.rejects(query(null, select), { code: "42501" });
  assert.deepEqual((await query(3, select)).rows, []);
  await assert.rejects(put(3, 101, "Voz", "Voice"), { code: "42501" });
  await assert.rejects(put(1, 102, "Voz", "Voice"), { code: "42501" });
  await assert.rejects(put(1, 101, "Voz", "Voice", 2), { code: "42501" });
  await assert.rejects(put(1, 101, "example@example.test", "Email"), { code: "23514" });
  await assert.rejects(put(1, 101, "Tel", "0011223344"), { code: "23514" });
  await assert.rejects(
    query(1, "update public.gervis_learning set club_id=$1 where phrase='Caja'", [uid(102)]),
    { code: "42501" },
  );
  assert.equal((await query(1, "delete from public.gervis_learning")).affectedRows, 1);
  assert.deepEqual((await query(1, select)).rows, []);
  assert.equal((await query(2, select)).rows.length, 1);
  await db.query("update public.clubs set active=false where id=$1", [uid(102)]);
  assert.deepEqual((await query(2, select)).rows, []);
  await assert.rejects(put(2, 102, "Voz", "Voice"), { code: "42501" });
});
