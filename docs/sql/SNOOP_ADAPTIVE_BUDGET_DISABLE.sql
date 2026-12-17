-- Emergency stop, execute only after approval. Keep the metering records intact.
-- The old engine uses different metering. Keep it disabled until independently approved.
-- In-flight calls must be allowed to settle against their original holds.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.snoop_ai_mode(uuid),
 public.snoop_ai_reserve(uuid,uuid,uuid,text,integer,boolean) FROM service_role;
UPDATE public.snoop_ai_month SET enabled=false WHERE enabled;
COMMIT;
-- To reverse the stop, restore only the two grants above and explicitly re-approve
-- the current month's configuration for each eligible club, checking all prior spend.
