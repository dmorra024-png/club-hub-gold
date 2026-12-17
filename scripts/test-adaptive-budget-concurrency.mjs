// Concurrent PostgreSQL sessions. No host database access, TCP exposure, volumes,
// real JWTs, cloud services or image downloads. Only a disposable tmpfs instance.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  separationBootstrapSql,
  separationInitializationSql,
  uid,
} from "../tests/helpers/separation-db.mjs";

function docker(args, input = "") {
  return new Promise((resolve, reject) => {
    const task = execFile(
      "docker",
      ["--host=unix:///var/run/docker.sock", ...args],
      { env: { PATH: process.env.PATH }, timeout: 60000 },
      (error, out) => (error ? reject(error) : resolve(out.trim())),
    );
    task.stdin.on("error", () => {});
    task.stdin.end(input);
  });
}
const db = await docker([
  "run",
  "--detach",
  "--rm",
  "--network",
  "none",
  "--pull",
  "never",
  "--tmpfs",
  "/var/lib/postgresql/data:rw,noexec,nosuid,size=256m",
  "-e",
  "POSTGRES_HOST_AUTH_METHOD=trust",
  "postgres:17-alpine",
]);
assert.match(db, /^[a-f0-9]{64}$/);
try {
  for (let tries = 0; ; tries++) {
    try {
      await docker(["exec", db, "pg_isready", "-U", "postgres", "-h", "127.0.0.1"]);
      break;
    } catch (error) {
      if (tries >= 60) throw error;
      await sleep(250);
    }
  }
  const sql = (input) =>
    docker(
      [
        "exec",
        "-i",
        db,
        "psql",
        "-X",
        "-qAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
      ],
      input,
    );
  const a = uid(501),
    b = uid(502);
  await sql(separationBootstrapSql + "\n" + (await separationInitializationSql()));
  await sql(
    await readFile("supabase/migrations/20261106150000_platform_club_separation.sql", "utf8"),
  );
  await sql(await readFile("supabase/migrations/20261217090000_adaptive_budget.sql", "utf8"));
  await sql(`
   INSERT INTO auth.users(id,email,email_confirmed_at)
      VALUES ('${uid(1)}','a@example.test',now()),('${uid(2)}','b@example.test',now()),('${uid(3)}','c@example.test',now());
   INSERT INTO public.clubs(id,name,slug) VALUES
      ('${a}','Synthetic A','budget-test-a'),('${b}','Synthetic B','budget-test-b');
   INSERT INTO public.user_roles(user_id,role,club_id,permissions)
      VALUES ('${uid(1)}','admin','${a}','{}'),('${uid(2)}','admin','${b}','{}'),
             ('${uid(3)}','collaborator','${a}','{manage_members}');
   INSERT INTO public.snoop_ai_month(club_id,month,enabled,expires_at,price_revision,fixed_microeur,paid_limit)
   SELECT id,date_trunc('month',now() AT TIME ZONE 'UTC')::date,true,
       (date_trunc('month',now() AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC',
       'race',2999000,3000000 FROM public.clubs WHERE id IN ('${a}','${b}');`);
  const call = (query) =>
    sql(`BEGIN; SET LOCAL ROLE service_role;
    SET LOCAL request.jwt.claim.role='service_role';
    SELECT ${query};
    SELECT pg_sleep(0.03);
    COMMIT;`);
  const reserve = (club, user, n) =>
    call(
      `public.snoop_ai_reserve('${club}','${uid(user)}','${uid(n)}','stt',200,false)->>'allowed'`,
    );
  const snapshot = (club) =>
    sql(`SELECT fixed_microeur+exposure, count(request_id),
       coalesce(sum(coalesce(actual,maximum)),0)=exposure
       FROM public.snoop_ai_month LEFT JOIN public.snoop_ai_charge USING(club_id,month)
       WHERE club_id='${club}' GROUP BY fixed_microeur,exposure;`);
  const run = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const [cap, replay] = await Promise.all([
    run(18, (i) => reserve(a, i % 2 ? 1 : 3, 100 + i)),
    run(8, () => reserve(b, 2, 200)),
  ]);
  assert.equal(cap.filter((x) => x === "true").length, 5);
  assert.equal(replay.filter((x) => x === "true").length, 1);
  assert.equal(await snapshot(a), "3000000|5|t");
  assert.equal(await snapshot(b), "2999200|1|t");
  const winning = uid(100 + cap.indexOf("true"));
  const refunds = await run(10, () =>
    call(`public.snoop_ai_settle('${a}','${winning}',1,'{"billedMs":100}')`),
  );
  assert.deepEqual(refunds, Array(10).fill("t"));
  assert.equal(await snapshot(a), "2999801|5|t");
  assert.equal(await reserve(a, 1, 700), "false");
  assert.equal(await snapshot(b), "2999200|1|t");
  console.log(
    "PostgreSQL 17 • 18 concurrent reservations across 2 operators, 5 admitted at €3.00 cap; 8 concurrent retries in other club, one admitted; 10 concurrent settlements, one refund. Both ledgers balance.",
  );
} finally {
  await docker(["stop", "--time", "3", db]);
}
