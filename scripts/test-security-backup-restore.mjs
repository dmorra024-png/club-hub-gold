import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { PGlite } from "@electric-sql/pglite";
import { separationDatabase, uid } from "../tests/helpers/separation-db.mjs";

// Deliberately no target URL, credentials, command arguments, production reads
// or durable archive output. This is a local synthetic restoration rehearsal.
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validateArchive = (bytes, expected) => {
  assert.equal(hash(bytes), expected, "Restore rejected: archive integrity mismatch");
};
const actor = (db, id, sql) => db.transaction(async tx => {
  await tx.exec("SET LOCAL ROLE authenticated");
  await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [id]);
  return tx.query(sql);
});
const catalog = async db => ({
  policies: (await db.query("SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies ORDER BY schemaname,tablename,policyname")).rows,
  grants: (await db.query("SELECT table_schema,table_name,grantee,privilege_type FROM information_schema.role_table_grants WHERE table_schema IN ('public','storage','auth') ORDER BY table_schema,table_name,grantee,privilege_type")).rows,
  functions: (await db.query("SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args,p.prosecdef,p.proacl,pg_get_functiondef(p.oid) definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','auth') AND p.prokind='f' ORDER BY n.nspname,p.proname,args")).rows,
});
let source, restored;
try {
  source = await separationDatabase();
  for (const n of [1,2]) {
    await source.query("INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())", [uid(n), `synthetic-backup-${n}@example.invalid`]);
    await source.query("INSERT INTO public.clubs(id,name,slug) VALUES($1,$2,$3)", [uid(100+n),`Synthetic backup club ${n}`,`synthetic-backup-${n}`]);
    await source.query("INSERT INTO public.user_roles(user_id,role,club_id,permissions) VALUES($1,'admin',$2,'{}')", [uid(n),uid(100+n)]);
    await source.query("INSERT INTO public.members(id,club_id,first_name,last_name,birth_date,dni_number,expires_at) VALUES($1,$2,'Synthetic','Backup','2000-01-01',$3,current_date+30)", [uid(200+n),uid(100+n),`FAKE-BACKUP-${n}`]);
  }
  await source.exec(await readFile(new URL("../supabase/migrations/20261106150000_platform_club_separation.sql",import.meta.url),"utf8"));
  const expectedCatalog = await catalog(source);
  const expectedMembers = (await source.query("SELECT * FROM public.members ORDER BY id")).rows;
  const started = performance.now();
  const snapshot = await source.dumpDataDir();
  const bytes = new Uint8Array(await snapshot.arrayBuffer());
  const digest = hash(bytes);
  validateArchive(bytes,digest);
  const tampered = bytes.slice();
  tampered[Math.floor(tampered.length/2)] ^= 1;
  assert.throws(()=>validateArchive(tampered,digest), /integrity mismatch/);
  await source.close(); source = null;
  restored = new PGlite({loadDataDir:new Blob([bytes])});
  await restored.waitReady;
  assert.deepEqual((await restored.query("SELECT * FROM public.members ORDER BY id")).rows,expectedMembers,"Restore preserves the exact synthetic record set");
  assert.deepEqual(await catalog(restored),expectedCatalog,"Restore preserves policy, grant and privileged-function definitions");
  for (const n of [1,2]) {
    const visible = await actor(restored,uid(n),"SELECT id,club_id FROM public.members");
    assert.deepEqual(visible.rows,[{id:uid(200+n),club_id:uid(100+n)}]);
    const foreign = await actor(restored,uid(n),`SELECT id FROM public.members WHERE club_id='${uid(100+(n===1?2:1))}'`);
    assert.equal(foreign.rows.length,0,"Cross-club reads remain denied after restore");
    await assert.rejects(()=>actor(restored,uid(n),`INSERT INTO public.members(club_id,first_name,last_name,birth_date,dni_number) VALUES('${uid(100+(n===1?2:1))}','Synthetic','Forbidden','2000-01-01','FAKE-FORBIDDEN')`));
  }
  const anon = await restored.transaction(async tx => {
    await tx.exec("SET LOCAL ROLE anon");
    return tx.query("SELECT id FROM public.members");
  }).catch(error=>({denied:error.code==='42501'}));
  assert(anon.denied || anon.rows.length===0,"Anonymous member access remains denied after restore");
  console.log(JSON.stringify({result:"PASS",engine:"isolated PostgreSQL/PGlite",data:"synthetic only",members:expectedMembers.length,clubs:2,policies:expectedCatalog.policies.length,grants:expectedCatalog.grants.length,archiveBytes:bytes.length,archiveIntegrity:"SHA-256 verified; tamper rejected",restoreAndVerificationMs:Math.round(performance.now()-started),checks:["exact records restored","policy/grant/function catalog preserved","both clubs see only their members","cross-club writes rejected","anonymous access denied"],productionBackupVerified:false,supabaseAuthStorageServicesVerified:false}));
} finally {
  await source?.close();
  await restored?.close();
}
