-- Additive. No club is enrolled by this migration. Amounts are integer micro-EUR.
-- Owner provisions each UTC month only after approving fixed costs (including any
-- previous engine spend), provider ceilings, FX, taxes and billing granularity.
-- Disable a club by setting enabled=false. Leave the ledger intact on rollback.
BEGIN;
CREATE TABLE public.snoop_ai_month (
  club_id uuid NOT NULL,
  month date NOT NULL CHECK (isfinite(month) AND extract(day FROM month)=1),
  enabled boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  price_revision text NOT NULL CHECK (price_revision ~ '^[A-Za-z0-9._-]{1,64}$'),
  fixed_microeur integer NOT NULL CHECK (fixed_microeur BETWEEN 1 AND 2999999),
  saving_at integer NOT NULL DEFAULT 1800000 CHECK (saving_at BETWEEN 0 AND 2100000),
  paid_limit integer NOT NULL DEFAULT 2100000 CHECK (paid_limit BETWEEN 1 AND 3000000),
  -- All admitted requests count in full until a receipt reduces the hold.
  exposure integer NOT NULL DEFAULT 0 CHECK (exposure >= 0),
  halted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (club_id,month),
  CHECK (saving_at <= paid_limit AND fixed_microeur::bigint + exposure <= paid_limit),
  CHECK (expires_at AT TIME ZONE 'UTC' > month::timestamp AND
         expires_at AT TIME ZONE 'UTC' <= month + interval '1 month')
);

CREATE TABLE public.snoop_ai_charge (
  request_id uuid PRIMARY KEY,
  club_id uuid NOT NULL, month date NOT NULL, actor_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN
    ('stt','tts','luna','terra','web','embedding','worker','memory','llm','search','asr',
     'db','llm_fast','llm_complex','legacy','translation')),
  mode text NOT NULL CHECK (mode IN ('F','S')),
  price_revision text NOT NULL,
  maximum integer NOT NULL CHECK (maximum BETWEEN 1 AND 3000000),
  actual bigint CHECK (actual >= 0),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','unknown','settled','overrun')),
  usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  FOREIGN KEY (club_id,month) REFERENCES public.snoop_ai_month(club_id,month),
  CHECK ((actual IS NULL AND state IN ('reserved','unknown')) OR
         (actual IS NOT NULL AND ((actual <= maximum AND state='settled') OR
                                  (actual > maximum AND state='overrun'))))
);
CREATE INDEX snoop_ai_reconciliation ON public.snoop_ai_charge (club_id,month,state,kind);
ALTER TABLE public.snoop_ai_month ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snoop_ai_charge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.snoop_ai_month,public.snoop_ai_charge FROM PUBLIC,anon,authenticated,service_role;

-- Advisory only. A successful reservation is always required immediately before a call.
CREATE FUNCTION public.snoop_ai_mode(p_club uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t timestamptz:=clock_timestamp();
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   RAISE EXCEPTION 'AI ledger access denied' USING ERRCODE='42501';
 END IF;
 RETURN coalesce((
   SELECT CASE WHEN m.fixed_microeur+m.exposure>=m.saving_at THEN 'S' ELSE 'F' END
   FROM public.snoop_ai_month m JOIN public.clubs c ON c.id=m.club_id
   WHERE m.club_id=p_club AND m.month=date_trunc('month',t AT TIME ZONE 'UTC')::date
     AND m.enabled AND NOT m.halted AND m.expires_at>t+interval '1 minute'
     AND m.fixed_microeur+m.exposure<m.paid_limit
     AND c.active AND (c.subscription_expires_at IS NULL OR c.subscription_expires_at>t)
 ),'local');
END $$;

CREATE FUNCTION public.snoop_ai_reserve(
  p_club uuid, p_actor uuid, p_id uuid, p_kind text, p_max integer, p_restricted boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.snoop_ai_month; t timestamptz; total integer; route text;
  deny CONSTANT jsonb := '{"allowed":false,"mode":"local"}';
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   RAISE EXCEPTION 'AI ledger access denied' USING ERRCODE='42501';
 END IF;
 IF p_max IS NULL OR p_max NOT BETWEEN 1 AND 3000000 OR p_restricted IS NULL
    OR p_id IS NULL OR p_actor IS NULL OR p_kind IS NULL THEN RETURN deny; END IF;
 -- This row, not the actor or device, is the lock for all spending by a club.
 SELECT * INTO m FROM public.snoop_ai_month
 WHERE club_id=p_club AND month=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date
 FOR UPDATE;
 t:=clock_timestamp();
 IF m.club_id IS NULL OR NOT m.enabled OR m.halted OR m.expires_at<=t+interval '1 minute'
    OR NOT EXISTS (
      SELECT 1 FROM public.user_roles r JOIN public.clubs c ON c.id=r.club_id
      WHERE r.user_id=p_actor AND r.club_id=p_club AND r.role IN ('admin','collaborator')
        AND c.active AND (c.subscription_expires_at IS NULL OR c.subscription_expires_at>t)
    ) OR public.is_super_admin(p_actor) IS NOT FALSE THEN RETURN deny; END IF;
 total:=m.fixed_microeur+m.exposure+p_max;
 IF total>m.paid_limit THEN RETURN deny; END IF;
 route:=CASE WHEN total>=m.saving_at THEN 'S' ELSE 'F' END;
 IF route='S' AND (p_restricted OR p_kind IN ('terra','llm_complex','legacy','web','search','tts')) THEN
    RETURN '{"allowed":false,"mode":"S"}'::jsonb;
 END IF;
 -- A lost RPC response is not permission to replay a possibly billed call.
 INSERT INTO public.snoop_ai_charge(request_id,club_id,month,actor_id,kind,mode,maximum,price_revision)
 VALUES(p_id,p_club,m.month,p_actor,p_kind,route,p_max,m.price_revision)
 ON CONFLICT(request_id) DO NOTHING;
 IF NOT FOUND THEN RETURN deny; END IF;
 UPDATE public.snoop_ai_month SET exposure=exposure+p_max
 WHERE club_id=p_club AND month=m.month;
 RETURN jsonb_build_object('allowed',true,'mode',route,'requestId',p_id,'maximum',p_max);
END $$;

CREATE FUNCTION public.snoop_ai_settle(p_club uuid,p_id uuid,p_actual bigint,p_usage jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE charge public.snoop_ai_charge; period date;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   RAISE EXCEPTION 'AI ledger access denied' USING ERRCODE='42501';
 END IF;
 IF p_actual<0 OR jsonb_typeof(p_usage) IS DISTINCT FROM 'object' OR length(p_usage::text)>1024 THEN
   RETURN false;
 END IF;
 -- No transcript, URLs, query text or provider bodies. Only measured counters.
 IF EXISTS (
   SELECT 1 FROM jsonb_each(p_usage) entry WHERE
   entry.key NOT IN ('inputTokens','cachedTokens','cacheWriteTokens','outputTokens','reasoningTokens',
                     'durationMs','billedMs','characters','requests','bytes','cpuMs','status','retries')
   OR jsonb_typeof(entry.value)<>'number' OR entry.value::text !~ '^[0-9]{1,16}$'
 ) THEN RETURN false; END IF;
 SELECT month INTO period FROM public.snoop_ai_charge WHERE club_id=p_club AND request_id=p_id;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Same lock order as reserve. A late receipt always reconciles its original month,
 -- even if the club is disabled or the operator has since lost access.
 PERFORM 1 FROM public.snoop_ai_month WHERE club_id=p_club AND month=period FOR UPDATE;
 SELECT * INTO STRICT charge FROM public.snoop_ai_charge
 WHERE club_id=p_club AND request_id=p_id FOR UPDATE;
 IF charge.state='overrun' THEN RETURN false; END IF;
 IF charge.state='settled' OR (charge.state='unknown' AND p_actual IS NULL) THEN
   RETURN charge.actual IS NOT DISTINCT FROM p_actual AND charge.usage=p_usage;
 END IF;
 UPDATE public.snoop_ai_charge SET actual=p_actual,usage=p_usage,settled_at=clock_timestamp(),
   state=CASE WHEN p_actual IS NULL THEN 'unknown'
              WHEN p_actual>maximum THEN 'overrun' ELSE 'settled' END
 WHERE request_id=p_id AND club_id=p_club;
 IF p_actual IS NULL THEN RETURN true; END IF;
 IF p_actual>charge.maximum THEN
   -- Keep full exposure and record the uncapped discrepancy for investigation.
   UPDATE public.snoop_ai_month SET halted=true WHERE club_id=p_club AND month=period;
   RETURN false;
 END IF;
 UPDATE public.snoop_ai_month SET exposure=exposure-charge.maximum+p_actual::integer
 WHERE club_id=p_club AND month=period;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.snoop_ai_mode(uuid),
 public.snoop_ai_reserve(uuid,uuid,uuid,text,integer,boolean),
 public.snoop_ai_settle(uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.snoop_ai_mode(uuid),
 public.snoop_ai_reserve(uuid,uuid,uuid,text,integer,boolean),
 public.snoop_ai_settle(uuid,uuid,bigint,jsonb) TO service_role;
COMMIT;
