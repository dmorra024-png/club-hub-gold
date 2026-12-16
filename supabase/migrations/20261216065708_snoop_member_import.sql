-- Only inserts. An import never renews or overwrites an existing member.
BEGIN;
CREATE TABLE snoop_private.import_batches (
 club_id uuid NOT NULL REFERENCES public.clubs(id), request_id uuid NOT NULL,
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 fingerprint bytea NOT NULL, quantity integer NOT NULL, undone_at timestamptz,
 PRIMARY KEY (club_id,request_id)
);
CREATE TABLE snoop_private.import_items (
 club_id uuid NOT NULL, request_id uuid NOT NULL, member_id uuid NOT NULL,
 fingerprint bytea NOT NULL, PRIMARY KEY (club_id,request_id,member_id),
 FOREIGN KEY (club_id,request_id) REFERENCES snoop_private.import_batches
);
ALTER TABLE snoop_private.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE snoop_private.import_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snoop_private.import_batches,snoop_private.import_items FROM PUBLIC,anon,authenticated;

CREATE FUNCTION snoop_private.manage_import(p_action text,p_club uuid,p_request uuid,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor_id uuid:=auth.uid(); batch snoop_private.import_batches; item public.members;
 row_data jsonb; total integer:=0; signature bytea; today date:=(now() AT TIME ZONE 'Europe/Madrid')::date;
BEGIN
 IF actor_id IS NULL OR p_club IS NULL OR p_club IS DISTINCT FROM public.current_club_id()
 OR NOT public.can_operate_club(p_club,'manage_members') THEN
  RAISE EXCEPTION 'Sin permiso para importar' USING ERRCODE='42501';
 END IF;
 IF p_action='history' THEN
  RETURN (SELECT coalesce(jsonb_agg(b ORDER BY b.created_at DESC),'[]'::jsonb) FROM (
   SELECT request_id,created_at,quantity FROM snoop_private.import_batches
    WHERE club_id=p_club AND actor=actor_id AND undone_at IS NULL ORDER BY created_at DESC LIMIT 10
  ) b);
 END IF;
 IF p_action='check' THEN
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows)>5000
   THEN RAISE EXCEPTION 'Lista de documentos no válida' USING ERRCODE='22023'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(DISTINCT k.dni),'[]'::jsonb)
   FROM jsonb_array_elements_text(p_rows) k(dni) JOIN public.members m
    ON m.club_id=p_club AND snoop_private.document_key(m.dni_number)=snoop_private.document_key(k.dni));
 END IF;
 IF p_request IS NULL THEN RAISE EXCEPTION 'Falta identificador de lote' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_club::text,2));
 SELECT * INTO batch FROM snoop_private.import_batches WHERE club_id=p_club AND request_id=p_request FOR UPDATE;
 IF FOUND AND batch.actor<>actor_id THEN RAISE EXCEPTION 'Lote no disponible' USING ERRCODE='42501'; END IF;
 IF p_action='undo' THEN
  IF batch.request_id IS NULL THEN RAISE EXCEPTION 'Lote no disponible' USING ERRCODE='42501'; END IF;
  IF batch.undone_at IS NULL THEN
   -- Lock before comparing. Foreign keys block concurrent downstream references.
   PERFORM m.id FROM public.members m JOIN snoop_private.import_items i ON i.member_id=m.id AND i.club_id=m.club_id
     WHERE i.club_id=p_club AND i.request_id=p_request ORDER BY m.id FOR UPDATE OF m;
   DELETE FROM public.members m USING snoop_private.import_items i
   WHERE i.club_id=p_club AND i.request_id=p_request AND m.club_id=i.club_id AND m.id=i.member_id
    AND m.registration_pending AND i.fingerprint=sha256(convert_to(to_jsonb(m)::text,'UTF8'))
    AND NOT EXISTS(SELECT FROM public.check_ins WHERE member_id=m.id)
    AND NOT EXISTS(SELECT FROM public.orders WHERE member_id=m.id)
    AND NOT EXISTS(SELECT FROM public.membership_receipts WHERE member_id=m.id)
    AND NOT EXISTS(SELECT FROM public.members AS other WHERE to_jsonb(other)->>'avalador_member_id'=m.id::text);
   GET DIAGNOSTICS total=ROW_COUNT;
   IF total<>batch.quantity THEN
    RAISE EXCEPTION 'El lote contiene fichas modificadas o vinculadas. No se ha eliminado ninguna.' USING ERRCODE='23514';
   END IF;
   UPDATE snoop_private.import_batches SET undone_at=now() WHERE club_id=p_club AND request_id=p_request;
  END IF;
  RETURN jsonb_build_object('request_id',p_request,'undone',batch.quantity);
 END IF;
 IF p_action IS DISTINCT FROM 'import' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 5000 OR pg_column_size(p_rows)>10485760 THEN
  RAISE EXCEPTION 'Lote no válido' USING ERRCODE='22023';
 END IF;
 signature:=sha256(convert_to(p_rows::text,'UTF8'));
 IF batch.request_id IS NOT NULL THEN
  IF batch.undone_at IS NOT NULL OR batch.fingerprint<>signature THEN
   RAISE EXCEPTION 'Lote incompatible. Revisa el historial.' USING ERRCODE='23505';
  END IF;
  RETURN jsonb_build_object('request_id',p_request,'inserted',batch.quantity);
 END IF;
 INSERT INTO snoop_private.import_batches(club_id,request_id,actor,fingerprint,quantity)
 VALUES(p_club,p_request,actor_id,signature,jsonb_array_length(p_rows));
 FOR row_data IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  IF coalesce(row_data->>'birth_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR coalesce(row_data->>'expires_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR (row_data->>'expires_at')::date<today
    OR coalesce(snoop_private.document_key(row_data->>'dni_number'),'') !~ '^[A-Z0-9]{3,40}$'
    OR jsonb_typeof(row_data->'first_name') IS DISTINCT FROM 'string'
    OR jsonb_typeof(row_data->'last_name') IS DISTINCT FROM 'string'
    OR length(row_data->>'first_name')>120 OR length(row_data->>'last_name')>160 THEN
    RAISE EXCEPTION 'Verifica nombre, documento, fecha de nacimiento y vencimiento de la fila %',total+1 USING ERRCODE='22023';
  END IF;
  INSERT INTO public.members(club_id,first_name,last_name,dni_number,birth_date,expires_at,joined_at,
    email,phone,city,address,postal_code,imported_at,registration_pending,created_by)
   VALUES(p_club,btrim(row_data->>'first_name'),btrim(row_data->>'last_name'),snoop_private.document_key(row_data->>'dni_number'),
     (row_data->>'birth_date')::date,(row_data->>'expires_at')::date,today,lower(nullif(row_data->>'email','')),
     nullif(row_data->>'phone',''),nullif(row_data->>'city',''),nullif(row_data->>'address',''),
     nullif(row_data->>'postal_code',''),now(),true,actor_id) RETURNING * INTO item;
  INSERT INTO snoop_private.import_items(club_id,request_id,member_id,fingerprint)
   VALUES(p_club,p_request,item.id,sha256(convert_to(to_jsonb(item)::text,'UTF8')));
  total:=total+1;
 END LOOP;
 RETURN jsonb_build_object('request_id',p_request,'inserted',total);
END $$;
CREATE FUNCTION public.snoop_member_import(p_action text,p_club uuid,p_request uuid DEFAULT NULL,p_rows jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT snoop_private.manage_import(p_action,p_club,p_request,p_rows)
$$;
REVOKE ALL ON FUNCTION snoop_private.manage_import(text,uuid,uuid,jsonb),public.snoop_member_import(text,uuid,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION snoop_private.manage_import(text,uuid,uuid,jsonb),public.snoop_member_import(text,uuid,uuid,jsonb) TO authenticated;

-- The reviewer must supply original identity evidence, not just a member number.
CREATE FUNCTION snoop_private.confirm_import(p_member uuid,p_birth date,p_document text,p_version text,p_sponsor text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid:=public.current_club_id(); m public.members; prefix text; sponsor public.members;
BEGIN
 IF auth.uid() IS NULL OR c IS NULL OR NOT public.can_operate_club(c,'manage_members')
 THEN RAISE EXCEPTION 'Sin permiso' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.members WHERE id=p_member AND club_id=c AND registration_pending FOR UPDATE;
 IF NOT FOUND OR m.birth_date IS DISTINCT FROM p_birth OR snoop_private.document_key(m.dni_number) IS DISTINCT FROM snoop_private.document_key(p_document)
 OR nullif(btrim(p_version),'') IS NULL THEN RAISE EXCEPTION 'No se pudo verificar la identidad' USING ERRCODE='23514'; END IF;
 prefix:='clubs/'||c::text||'/members/'||p_member::text||'/';
 IF NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='snoop-docs' AND name=prefix||'dni.jpg')
 OR NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='snoop-docs' AND name=prefix||'signature.png')
 THEN RAISE EXCEPTION 'Falta el documento o la firma' USING ERRCODE='23514'; END IF;
 IF nullif(btrim(p_sponsor),'') IS NOT NULL THEN
  SELECT * INTO sponsor FROM public.members
    WHERE club_id=c AND id<>p_member AND member_number=btrim(p_sponsor)
     AND NOT registration_pending AND snoop_private.adult(birth_date)
     AND expires_at>=(statement_timestamp() AT TIME ZONE 'Europe/Madrid')::date FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verifica el número y la vigencia del avalador del club.' USING ERRCODE='23514'; END IF;
 ELSIF EXISTS(SELECT FROM public.club_member_field_config WHERE club_id=c AND field_key='avalador' AND visible AND required) THEN
   RAISE EXCEPTION 'El club requiere un socio avalador.' USING ERRCODE='23514';
 END IF;
 UPDATE public.members SET avalador_member_id=sponsor.id,avalador_member_number=sponsor.member_number,
   avalador_first_name=sponsor.first_name,avalador_last_name=sponsor.last_name,registration_pending=false,dni_photo_path=prefix||'dni.jpg',signature_path=prefix||'signature.png',
   contract_signed_at=now(),contract_version=p_version WHERE id=p_member AND club_id=c RETURNING * INTO m;
 IF NOT snoop_private.member_ready(m) THEN RAISE EXCEPTION 'Inscripción incompleta o caducada. Revisa la ficha.' USING ERRCODE='23514'; END IF;
 RETURN p_member;
END $$;
CREATE FUNCTION public.snoop_confirm_import(p_member uuid,p_birth date,p_document text,p_version text,p_sponsor text DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT snoop_private.confirm_import(p_member,p_birth,p_document,p_version,p_sponsor)
$$;
REVOKE ALL ON FUNCTION snoop_private.confirm_import(uuid,date,text,text,text),public.snoop_confirm_import(uuid,date,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION snoop_private.confirm_import(uuid,date,text,text,text),public.snoop_confirm_import(uuid,date,text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
