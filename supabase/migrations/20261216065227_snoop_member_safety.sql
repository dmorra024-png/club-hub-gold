-- No backfill. Legacy dates must be verified before an account can be used.
BEGIN;
CREATE SCHEMA IF NOT EXISTS snoop_private;
REVOKE ALL ON SCHEMA snoop_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA snoop_private TO authenticated;

ALTER TABLE public.clubs ADD COLUMN IF NOT EXISTS access_control_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.members ADD COLUMN IF NOT EXISTS imported_at timestamptz,
 ADD COLUMN IF NOT EXISTS registration_pending boolean NOT NULL DEFAULT false;

-- Snapshot the existing cohort during the table lock. No update, no guessed
-- sponsor, no entitlement for later inserts (including backdated imports).
ALTER TABLE public.members ADD COLUMN sponsor_legacy boolean NOT NULL DEFAULT true;
ALTER TABLE public.members ALTER COLUMN sponsor_legacy SET DEFAULT false;
CREATE FUNCTION snoop_private.guard_sponsor_legacy() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   new.sponsor_legacy := false;
 ELSE
   -- Once a sponsor is recorded, removing them cannot reactivate the exception.
   new.sponsor_legacy := old.sponsor_legacy AND old.avalador_member_id IS NULL;
 END IF;
 IF new.avalador_member_id IS NOT NULL OR new.registration_pending
    OR new.imported_at IS NOT NULL THEN new.sponsor_legacy := false; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION snoop_private.guard_sponsor_legacy() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snoop_guard_sponsor_legacy BEFORE INSERT OR UPDATE ON public.members
 FOR EACH ROW EXECUTE FUNCTION snoop_private.guard_sponsor_legacy();

CREATE FUNCTION snoop_private.adult(b date) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(b > date '1900-01-01' AND b <=
   ((statement_timestamp() AT TIME ZONE 'Europe/Madrid')::date - interval '18 years')::date,false)
$$;
CREATE FUNCTION snoop_private.document_key(dni text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT upper(regexp_replace(dni,'[[:space:].-]','','g'))
$$;
REVOKE ALL ON FUNCTION snoop_private.adult(date),snoop_private.document_key(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION snoop_private.adult(date),snoop_private.document_key(text) TO authenticated,service_role;
GRANT USAGE ON SCHEMA snoop_private TO service_role;
-- Do not remove historical duplicates. Serialize new documents inside each club.
CREATE INDEX snoop_member_document ON public.members(club_id,snoop_private.document_key(dni_number));
CREATE FUNCTION snoop_private.validate_member() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE doc text := snoop_private.document_key(new.dni_number);
BEGIN
 IF NOT snoop_private.adult(new.birth_date) THEN
  RAISE EXCEPTION 'Verifica la fecha de nacimiento. Se requieren 18 años cumplidos.' USING ERRCODE='23514';
 END IF;
 IF NOT isfinite(new.expires_at) OR NOT isfinite(new.joined_at) OR
    nullif(btrim(new.first_name),'') IS NULL OR nullif(btrim(new.last_name),'') IS NULL THEN
  RAISE EXCEPTION 'Ficha de socio no válida' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND (new.club_id,new.id) IS DISTINCT FROM (old.club_id,old.id) THEN
  RAISE EXCEPTION 'No se permite cambiar la identidad del socio' USING ERRCODE='42501';
 END IF;
 IF current_user IN ('anon','authenticated') AND
  ((TG_OP='INSERT' AND (new.imported_at IS NOT NULL OR new.registration_pending)) OR
   (TG_OP='UPDATE' AND (new.imported_at,new.registration_pending) IS DISTINCT FROM (old.imported_at,old.registration_pending))) THEN
   RAISE EXCEPTION 'Verificación de ficha obligatoria' USING ERRCODE='42501';
 END IF;
 IF doc<>'' AND (TG_OP='INSERT' OR doc IS DISTINCT FROM snoop_private.document_key(old.dni_number)) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(new.club_id::text||doc,1));
  IF EXISTS(SELECT FROM public.members m WHERE m.club_id=new.club_id AND
       snoop_private.document_key(m.dni_number)=doc AND m.id<>new.id) THEN
   RAISE EXCEPTION 'Documento duplicado en el club' USING ERRCODE='23505';
  END IF;
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION snoop_private.validate_member() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snoop_validate_member BEFORE INSERT OR UPDATE ON public.members
 FOR EACH ROW EXECUTE FUNCTION snoop_private.validate_member();

CREATE FUNCTION snoop_private.member_ready(m public.members) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE cfg jsonb; revoked boolean; today date := (statement_timestamp() AT TIME ZONE 'Europe/Madrid')::date;
BEGIN
 IF m.id IS NULL OR m.registration_pending OR NOT snoop_private.adult(m.birth_date)
    OR m.joined_at>today OR m.expires_at<today OR NOT isfinite(m.expires_at)
    OR nullif(btrim(m.first_name),'') IS NULL OR nullif(btrim(m.last_name),'') IS NULL
    OR coalesce(snoop_private.document_key(m.dni_number),'')='' THEN RETURN false; END IF;
 SELECT jsonb_object_agg(field_key,visible AND required) INTO cfg
 FROM public.club_member_field_config WHERE club_id=m.club_id;
 IF (coalesce((cfg->>'dni_photo')::boolean,true) AND nullif(btrim(m.dni_photo_path),'') IS NULL)
 OR (coalesce((cfg->>'signature')::boolean,true) AND (nullif(btrim(m.signature_path),'') IS NULL
    OR m.contract_signed_at IS NULL OR nullif(btrim(m.contract_version),'') IS NULL))
 OR (coalesce((cfg->>'avalador')::boolean,false) AND to_jsonb(m)->>'avalador_member_id' IS NULL
     AND m.sponsor_legacy IS NOT TRUE)
 THEN RETURN false; END IF;
 IF to_regclass('public.socio_member_cards') IS NOT NULL THEN
  SELECT EXISTS(SELECT FROM public.socio_member_cards WHERE club_id=m.club_id AND member_id=m.id
    AND (NOT active OR revoked_at IS NOT NULL)) INTO revoked;
  IF revoked THEN RETURN false; END IF;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION snoop_private.member_ready(public.members) FROM PUBLIC,anon,authenticated;

-- The INSERT guard also applies to privileged order RPCs. Refunds and exits remain possible.
CREATE FUNCTION snoop_private.operation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.members;
BEGIN
 IF auth.uid() IS NULL OR new.club_id IS DISTINCT FROM public.current_club_id() THEN
  RAISE EXCEPTION 'Club no autorizado' USING ERRCODE='42501';
 END IF;
 IF TG_TABLE_NAME='check_ins' THEN
  IF new.scanned_by IS DISTINCT FROM auth.uid() OR NOT public.can_operate_club(new.club_id,'manage_members')
     OR NOT EXISTS(SELECT FROM public.clubs WHERE id=new.club_id AND access_control_enabled AND active FOR SHARE)
   THEN RAISE EXCEPTION 'Acceso no autorizado' USING ERRCODE='42501'; END IF;
  IF new.direction='out' THEN RETURN new; END IF;
 ELSIF TG_TABLE_NAME='socio_qr_scan_nonces' THEN
  IF new.scanned_by IS DISTINCT FROM auth.uid() OR NOT (public.can_operate_club(new.club_id,'manage_members') OR public.can_operate_club(new.club_id,'use_cash'))
   THEN RAISE EXCEPTION 'QR no autorizado' USING ERRCODE='42501'; END IF;
 ELSIF TG_TABLE_NAME='orders' AND NOT public.can_operate_club(new.club_id,'use_cash') THEN
  RAISE EXCEPTION 'Caja no autorizada' USING ERRCODE='42501';
 END IF;
 SELECT * INTO m FROM public.members WHERE id=new.member_id AND club_id=new.club_id FOR SHARE;
 IF NOT FOUND OR NOT snoop_private.member_ready(m) THEN
  RAISE EXCEPTION 'Verifica la identidad, mayoría de edad, inscripción y vigencia del socio' USING ERRCODE='23514';
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION snoop_private.operation_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snoop_access_guard BEFORE INSERT ON public.check_ins
 FOR EACH ROW EXECUTE FUNCTION snoop_private.operation_guard();
CREATE TRIGGER snoop_order_guard BEFORE INSERT ON public.orders
 FOR EACH ROW EXECUTE FUNCTION snoop_private.operation_guard();
DO $$ BEGIN
 IF to_regclass('public.socio_wallet_ledger') IS NOT NULL THEN
  CREATE TRIGGER snoop_wallet_member_guard BEFORE INSERT ON public.socio_wallet_ledger
   FOR EACH ROW WHEN (new.kind IN ('topup','spend')) EXECUTE FUNCTION snoop_private.operation_guard();
 END IF;
 IF to_regclass('public.socio_qr_scan_nonces') IS NOT NULL THEN
  CREATE TRIGGER snoop_qr_guard BEFORE INSERT ON public.socio_qr_scan_nonces
  FOR EACH ROW EXECUTE FUNCTION snoop_private.operation_guard();
 END IF;
END $$;

-- A scanner cannot forge an operator, a date or the direction. Each request id is retry-safe.
ALTER TABLE public.check_ins ADD COLUMN request_id uuid;
CREATE UNIQUE INDEX snoop_scan_id ON public.check_ins(club_id,request_id);
CREATE INDEX snoop_access_latest ON public.check_ins(club_id,member_id,created_at DESC);
REVOKE INSERT ON public.check_ins FROM PUBLIC,anon,authenticated;
CREATE FUNCTION snoop_private.record_access(p_member uuid,p_request uuid,p_document text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid:=public.current_club_id(); m public.members; last_event public.check_ins;
 at_time timestamptz; dir text;
BEGIN
 IF auth.uid() IS NULL OR c IS NULL OR NOT public.can_operate_club(c,'manage_members') OR p_request IS NULL
  THEN RAISE EXCEPTION 'Acceso no autorizado' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.members WHERE id=p_member AND club_id=c FOR UPDATE;
 IF NOT FOUND OR nullif(snoop_private.document_key(p_document),'') IS NULL
   OR snoop_private.document_key(m.dni_number) IS DISTINCT FROM snoop_private.document_key(p_document)
  THEN RAISE EXCEPTION 'No se pudo verificar el documento del socio' USING ERRCODE='23514'; END IF;
 SELECT * INTO last_event FROM public.check_ins WHERE club_id=c AND request_id=p_request;
 IF FOUND THEN
  IF last_event.scanned_by IS DISTINCT FROM auth.uid() OR last_event.member_id<>p_member
    THEN RAISE EXCEPTION 'Solicitud en conflicto' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',last_event.id,'direction',last_event.direction,'member',p_member);
 END IF;
 at_time:=clock_timestamp();
 SELECT * INTO last_event FROM public.check_ins WHERE club_id=c AND member_id=p_member
 AND created_at>=date_trunc('day',at_time,'Europe/Madrid') ORDER BY created_at DESC LIMIT 1;
 IF FOUND AND last_event.created_at > at_time-interval '3 seconds' THEN
  RAISE EXCEPTION 'Lectura repetida. Comprueba el último movimiento.' USING ERRCODE='23505';
 END IF;
 dir:=CASE WHEN last_event.direction='in' THEN 'out' ELSE 'in' END;
 INSERT INTO public.check_ins(club_id,member_id,scanned_by,direction,created_at,request_id)
 VALUES(c,p_member,auth.uid(),dir,at_time,p_request) RETURNING * INTO last_event;
 RETURN jsonb_build_object('id',last_event.id,'direction',dir,'member',p_member);
END $$;
CREATE FUNCTION public.snoop_record_access(p_member uuid,p_request uuid,p_document text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT snoop_private.record_access(p_member,p_request,p_document)
$$;
CREATE FUNCTION public.snoop_access_totals()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH events AS (SELECT direction,row_number() OVER (PARTITION BY member_id ORDER BY created_at DESC,id DESC) AS position
  FROM public.check_ins WHERE club_id=public.current_club_id() AND created_at>=date_trunc('day',now(),'Europe/Madrid'))
 SELECT jsonb_build_object('inside',count(*) FILTER(WHERE direction='in' AND position=1),
  'entries',count(*) FILTER(WHERE direction='in'),'exits',count(*) FILTER(WHERE direction='out'))
 FROM events
$$;
REVOKE ALL ON FUNCTION snoop_private.record_access(uuid,uuid,text),public.snoop_record_access(uuid,uuid,text),
 public.snoop_access_totals() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION snoop_private.record_access(uuid,uuid,text),public.snoop_record_access(uuid,uuid,text),
 public.snoop_access_totals() TO authenticated;
COMMIT;
