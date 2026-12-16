-- Only server-side registration and payment functions may set an entitlement.
-- Other permitted profile edits still pass through the row and age checks.
BEGIN;
CREATE FUNCTION snoop_private.protect_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user IN ('anon','authenticated') AND (
   TG_OP='INSERT' OR
   (new.member_number,new.joined_at,new.expires_at,new.plan_id,new.created_by,
    new.dni_photo_path,new.signature_path,new.contract_signed_at,new.contract_version,
    new.avalador_member_id,new.avalador_member_number,new.avalador_first_name,new.avalador_last_name)
    IS DISTINCT FROM
   (old.member_number,old.joined_at,old.expires_at,old.plan_id,old.created_by,
    old.dni_photo_path,old.signature_path,old.contract_signed_at,old.contract_version,
    old.avalador_member_id,old.avalador_member_number,old.avalador_first_name,old.avalador_last_name)
 ) THEN
   RAISE EXCEPTION 'Usa la inscripción, la revisión de documentos o la renovación autorizada' USING ERRCODE='42501';
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION snoop_private.protect_membership() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snoop_verified_entitlement BEFORE INSERT OR UPDATE ON public.members
 FOR EACH ROW EXECUTE FUNCTION snoop_private.protect_membership();
ALTER FUNCTION snoop_private.manage_import(text,uuid,uuid,jsonb) SET timezone='UTC';

-- Do not accept another club's path or a nonexistent uploaded file as evidence.
CREATE FUNCTION snoop_private.verify_member_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prefix text := 'clubs/'||new.club_id::text||'/members/'||new.id::text||'/';
BEGIN
 IF auth.uid() IS NULL THEN RETURN new; END IF;
 IF (nullif(btrim(new.dni_photo_path),'') IS NOT NULL AND
       (new.dni_photo_path<>prefix||'dni.jpg' OR NOT EXISTS(
         SELECT FROM storage.objects WHERE bucket_id='snoop-docs' AND name=prefix||'dni.jpg')))
 OR (nullif(btrim(new.signature_path),'') IS NOT NULL AND
       (new.signature_path<>prefix||'signature.png' OR NOT EXISTS(
         SELECT FROM storage.objects WHERE bucket_id='snoop-docs' AND name=prefix||'signature.png'))) THEN
   RAISE EXCEPTION 'No se pudo verificar el documento o la firma' USING ERRCODE='23514';
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION snoop_private.verify_member_upload() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snoop_verify_upload BEFORE INSERT OR UPDATE OF dni_photo_path,signature_path ON public.members
 FOR EACH ROW EXECUTE FUNCTION snoop_private.verify_member_upload();

-- One transaction for one-click unsubscribe. A failed insert never consumes the link.
-- Existing bounce/complaint evidence must be retained. No token or address in logs.
CREATE FUNCTION public.snoop_unsubscribe(p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE record public.email_unsubscribe_tokens;
BEGIN
 SELECT * INTO record FROM public.email_unsubscribe_tokens
  WHERE token=p_token AND nullif(btrim(p_token),'') IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'reason','invalid'); END IF;
 INSERT INTO public.suppressed_emails(email,reason)
 VALUES(lower(record.email),'unsubscribe') ON CONFLICT(email) DO NOTHING;
 IF record.used_at IS NOT NULL THEN
  RETURN jsonb_build_object('success',false,'reason','already_unsubscribed');
 END IF;
 UPDATE public.email_unsubscribe_tokens SET used_at=now() WHERE id=record.id;
 RETURN jsonb_build_object('success',true);
END $$;
REVOKE ALL ON FUNCTION public.snoop_unsubscribe(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.snoop_unsubscribe(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
