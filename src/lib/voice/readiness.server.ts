import { gervisOriginAllowed } from "../deepgram-pilot-policy.ts";
import { configuredProject, voiceDatabaseAllowed } from "./project.server.ts";

export function pilotReadiness(
  origin: URL,
  env: Record<string, unknown>,
  user: string,
  club: string,
) {
  const value = (name: string) => String(env[name] ?? process.env[name] ?? "");
  if (
    value("SNOOP_DEEPGRAM_PILOT_ENABLED") !== "true" ||
    value("GERVIS_SNOOP_EXPERIMENTAL") !== "true"
  )
    return "disabled";
  if (
    !user ||
    !club ||
    value("SNOOP_DEEPGRAM_PILOT_USER_ID") !== user ||
    value("SNOOP_DEEPGRAM_PILOT_CLUB_ID") !== club
  )
    return "account";
  if (!gervisOriginAllowed(origin, "true", value("SNOOP_GERVIS_ORIGIN"))) return "origin";
  if (
    !voiceDatabaseAllowed(value("SUPABASE_URL"), configuredProject(env)) ||
    !value("SUPABASE_PUBLISHABLE_KEY")
  )
    return "database";
  if (!value("SUPABASE_SERVICE_ROLE_KEY")) return "meter";
  if (!value("DEEPGRAM_API_KEY").trim()) return "provider";
  return "ready";
}
