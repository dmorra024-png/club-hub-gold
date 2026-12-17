import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseClubAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
// A single gateway. JSON envelope prevents tool schemas or database types
// becoming public RPCs. The server validates the payload before reserving.
export const adaptiveTurn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseClubAuth])
  .validator((v: unknown) => z.string().max(660000).parse(v))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "no-store, private");
    const { processTurn } = await import("./adaptive/turn.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    try {
      return JSON.stringify(await processTurn(data, getRequest(), context, supabaseAdmin));
    } catch {
      throw Error("SNOOP_ADAPTIVE_UNAVAILABLE");
    }
  });
