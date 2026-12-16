// Configuration only. No database read, socket, credit use, or value logging.
import { configuredProject, voiceDatabaseAllowed } from "../src/lib/voice/project.server.ts";
import { gervisOriginAllowed } from "../src/lib/deepgram-pilot-policy.ts";
import { z } from "zod";
const env = process.env;
const report = {};
for (const name of ["SNOOP_DEEPGRAM_PILOT_ENABLED", "GERVIS_SNOOP_EXPERIMENTAL"])
  report[name] = env[name] === "true" ? "enabled" : "disabled";
for (const name of ["SNOOP_DEEPGRAM_PILOT_USER_ID", "SNOOP_DEEPGRAM_PILOT_CLUB_ID"])
  report[name] = z.string().uuid().safeParse(env[name]).success
    ? "configured"
    : "absent_or_invalid";
for (const name of ["DEEPGRAM_API_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"])
  report[name] = env[name]?.trim() ? "present_not_verified" : "absent";
const origin = URL.parse(env.SNOOP_GERVIS_ORIGIN ?? "");
report.SNOOP_GERVIS_ORIGIN =
  origin && gervisOriginAllowed(origin, "true", env.SNOOP_GERVIS_ORIGIN)
    ? "configured"
    : "absent_or_invalid";
report.SUPABASE_URL = voiceDatabaseAllowed(env.SUPABASE_URL ?? "", configuredProject(env))
  ? "matches_project"
  : "absent_or_project_mismatch";
report.SNOOP_SUPABASE_PROJECT_REF = env.SNOOP_SUPABASE_PROJECT_REF
  ? configuredProject(env)
    ? "configured"
    : "invalid"
  : "default_pilot_only";
const blocked = Object.values(report).some((v) => /disabled|absent|invalid/.test(v));
for (const name of ["SNOOP_VOICE_EXECUTION_PILOT_ENABLED", "GERVIS_LEARNING_ENABLED"])
  report[name] = env[name] === "true" ? "enabled" : "off";
console.log(
  JSON.stringify(
    {
      report,
      blocked,
      liveAuthentication: false,
      providerContacted: false,
      creditsVerified: false,
    },
    null,
    2,
  ),
);
if (blocked) process.exitCode = 1;
