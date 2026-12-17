import { glossaryRequest, administerGlossary } from "./gervis-snoop/glossary";
import { pilotReadiness } from "./voice/readiness.server";
import { snoopRequestRuntime } from "./workers-ai.server";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseClubAuth } from "@/integrations/supabase/auth-middleware";
import { parseAccountAccess } from "./access-context";
import { deepgramPilotAllowed, normalizedPilotNames } from "./deepgram-pilot-policy";

function voiceEnvironment() {
  const req = getRequest();
  const env = (snoopRequestRuntime(req, undefined) ?? {}) as Record<string, unknown>;
  return { url: new URL(req.url), env };
}
function pilotFlags() {
  const { env } = voiceEnvironment();
  return {
    enabled: String(
      env.SNOOP_DEEPGRAM_PILOT_ENABLED ?? process.env.SNOOP_DEEPGRAM_PILOT_ENABLED ?? "",
    ),
    allowedUserId: String(
      env.SNOOP_DEEPGRAM_PILOT_USER_ID ?? process.env.SNOOP_DEEPGRAM_PILOT_USER_ID ?? "",
    ),
    allowedClubId: String(
      env.SNOOP_DEEPGRAM_PILOT_CLUB_ID ?? process.env.SNOOP_DEEPGRAM_PILOT_CLUB_ID ?? "",
    ),
  };
}
/**
 * A safe first gate for the admin-only voice pilot.
 * This endpoint does NOT create a Deepgram session, expose provider tokens,
 * send personal data, or enable any operational write.
 */
export const deepgramPilotCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseClubAuth])
  .validator((input: unknown) => {
    if (
      !input ||
      typeof input !== "object" ||
      (input as { consent?: unknown }).consent !== true ||
      Object.keys(input).some((key) => key !== "consent")
    )
      throw new Error("SNOOP_DEEPGRAM_CONSENT_REQUIRED");
    return { consent: true as const };
  })
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "no-store, private");
    const { data: accessData, error: accessError } =
      await context.supabase.rpc("snoop_access_context");
    if (accessError) throw new Error("SNOOP_DEEPGRAM_ACCESS_UNAVAILABLE");
    const access = parseAccountAccess(accessData);
    if (
      access.clubId !== context.clubId ||
      !deepgramPilotAllowed(access, context.userId, pilotFlags())
    )
      throw new Error("SNOOP_DEEPGRAM_NOT_AUTHORIZED");

    // User-scoped RLS plus explicit club filters; names only, never member,
    // financial, order, pricing or inventory quantities.
    const [categories, products] = await Promise.all([
      context.supabase
        .from("product_categories")
        .select("name")
        .eq("club_id", context.clubId)
        .or("archived.eq.false,archived.is.null")
        .order("name")
        .limit(35),
      context.supabase
        .from("products")
        .select("name")
        .eq("club_id", context.clubId)
        .or("active.eq.true,active.is.null")
        .order("name")
        .limit(35),
    ]);
    if (categories.error || products.error) throw new Error("SNOOP_DEEPGRAM_CATALOG_UNAVAILABLE");
    return {
      categories: normalizedPilotNames(categories.data),
      products: normalizedPilotNames(products.data),
      mode: "synthetic-preview" as const,
      writesEnabled: false as const,
      providerConnected: false as const,
    };
  });

/** Server-validated availability. Do not reveal allowed IDs or provider secrets. */
export const deepgramPilotStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseClubAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "no-store, private");
    const { url, env } = voiceEnvironment();
    const { adaptiveAccess, assignmentFor } = await import("./adaptive/policy.server");
    try {
      if (assignmentFor(context.clubId,env)) {
        const { data,error } = await context.supabase.rpc("snoop_access_context");
        if(error) throw Error("ACCESS_UNAVAILABLE");
        const mode=adaptiveAccess(env,url,parseAccountAccess(data),context.clubId,context.userId);
        return {enabled:true,unavailable:false,engine:"adaptive" as const,mode,
          glossary:(env.GERVIS_LEARNING_ENABLED ?? process.env.GERVIS_LEARNING_ENABLED)==="true",reason:"ready" as const};
      }
    } catch (e) {
      return {enabled:false, unavailable:true, reason:e instanceof Error&&e.message==="AI_PERMISSION"?"account":"database"};
    }
    const reason = pilotReadiness(url, env, context.userId, context.clubId);
    if (reason !== "ready") return { enabled: false, unavailable: true, reason };
    try {
      const { data, error } = await context.supabase.rpc("snoop_access_context");
      if (error) throw Error("ACCESS_UNAVAILABLE");
      const access = parseAccountAccess(data);
      if (
        access.clubId !== context.clubId ||
        !deepgramPilotAllowed(access, context.userId, pilotFlags())
      )
        return { enabled: false, unavailable: true, reason: "account" as const };
      return {
        enabled: true,
        unavailable: false,
        engine: "gervis" as const,
        glossary: (env.GERVIS_LEARNING_ENABLED ?? process.env.GERVIS_LEARNING_ENABLED) === "true",
        reason: "ready" as const,
      };
    } catch {
      return { enabled: false, unavailable: true, reason: "database" as const };
    }
  });

// A separate, operator-only capability. No agent tool, audio or transcript can call it.
export const gervisGlossary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseClubAuth])
  .validator((input: unknown) => glossaryRequest.parse(input))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "no-store, private");
    const { url, env } = voiceEnvironment();
    const setting = (key: string) => String(env[key] ?? process.env[key] ?? "");
    const request = getRequest();
    const {assignmentFor,adaptiveAccess} = await import("./adaptive/policy.server");
    const hybrid=assignmentFor(context.clubId,env);
    if (
      setting("GERVIS_LEARNING_ENABLED") !== "true" ||
      request.headers.get("Origin") !== url.origin ||
      (!hybrid && pilotReadiness(url, env, context.userId, context.clubId) !== "ready")
    )
      throw Error("GERVIS_GLOSSARY_DISABLED");
    const checked = await context.supabase.rpc("snoop_access_context");
    const access = parseAccountAccess(checked.data);
    if (
      checked.error ||
      access.clubId !== context.clubId ||
      (!hybrid && !deepgramPilotAllowed(access, context.userId, pilotFlags()))
    )
      throw Error("GERVIS_GLOSSARY_UNAUTHORIZED");
    if(hybrid)adaptiveAccess(env,url,access,context.clubId,context.userId);
    const jwt = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
    const { bindVoiceProject, configuredProject } = await import("./voice/project.server");
    const { createGervisSupabaseLearningStore } =
      await import("./gervis-snoop/supabase-learning-store.server");
    return bindVoiceProject(configuredProject(env), async () => {
      const store = createGervisSupabaseLearningStore({
        url: setting("SUPABASE_URL"),
        publishableKey: setting("SUPABASE_PUBLISHABLE_KEY"),
        jwt,
        access,
        authenticatedUserId: context.userId,
      });
      return administerGlossary(store, context.clubId, context.userId, data);
    })();
  });
