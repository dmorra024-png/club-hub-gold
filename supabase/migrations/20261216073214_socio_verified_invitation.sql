-- Short activation codes and legacy 48-character desk challenges are different flows.
-- Require a verified Socio account with the same email, never the invitation alone.
BEGIN;
CREATE TABLE snoop_private.socio_invitations(
 target uuid NOT NULL REFERENCES auth.users(id),club_id uuid NOT NULL REFERENCES public.clubs(id),
 member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
 issued_by uuid NOT NULL REFERENCES auth.users(id), issued_at timestamptz NOT NULL DEFAULT now(),
 fingerprint bytea NOT NULL, consumed_at timestamptz, revoked_at timestamptz,
 id uuid PRIMARY KEY DEFAULT gen_random_uuid()
);
ALTER TABLE snoop_private.socio_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snoop_private.socio_invitations FROM PUBLIC,anon,authenticated;
CREATE INDEX snoop_inviter_time ON snoop_private.socio_invitations(issued_by,issued_at);
CREATE UNIQUE INDEX snoop_pending_activation ON snoop_private.socio_invitations(target)
 WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE FUNCTION snoop_private.issue_socio_invitation(p_club_id uuid,p_member_id uuid,p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.members; recipient uuid; actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR p_club_id IS DISTINCT FROM public.current_club_id()
 OR NOT public.can_operate_club(p_club_id,'manage_members') THEN
  RAISE EXCEPTION 'Sin permiso' USING ERRCODE='42501';
 END IF;
 IF p_code IS NULL OR p_code !~ '^[0-9]{6}$' THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,7));
 IF (SELECT count(*) FROM snoop_private.socio_invitations WHERE issued_by=actor AND issued_at>now()-interval '1 hour')>=20 THEN
  RAISE EXCEPTION 'Demasiadas invitaciones' USING ERRCODE='42501';
 END IF;
 SELECT * INTO m FROM public.members WHERE id=p_member_id AND club_id=p_club_id FOR UPDATE;
 IF NOT FOUND OR NOT snoop_private.member_ready(m) OR nullif(btrim(m.email),'') IS NULL THEN RETURN false; END IF;
 SELECT u.id INTO recipient FROM auth.users u WHERE lower(u.email)=lower(btrim(m.email)) AND
 NOT EXISTS(SELECT FROM public.user_roles WHERE user_id=u.id) FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM public.socio_membership_links WHERE club_id=p_club_id AND member_id=m.id
   AND (auth_user_id<>recipient OR status<>'verified' OR revoked_at IS NOT NULL)) THEN RETURN false; END IF;
 INSERT INTO public.socio_member_cards(club_id,member_id,club_name,member_number,active,wallet_enabled)
 SELECT c.id,m.id,c.name,m.member_number,true,coalesce(w.enabled,false)
 FROM public.clubs c LEFT JOIN public.socio_club_wallet_settings w ON w.club_id=c.id
 WHERE c.id=m.club_id ON CONFLICT(club_id,member_id) DO NOTHING;
 INSERT INTO public.socio_wallet_accounts(club_id,member_id,balance_cents)
 SELECT m.club_id,m.id,0 FROM public.socio_member_cards c
 WHERE c.club_id=m.club_id AND c.member_id=m.id AND c.active AND c.wallet_enabled
 ON CONFLICT(club_id,member_id) DO NOTHING;
 UPDATE snoop_private.socio_invitations SET revoked_at=now()
 WHERE (target=recipient OR member_id=m.id) AND consumed_at IS NULL AND revoked_at IS NULL;
 INSERT INTO snoop_private.socio_invitations(target,club_id,member_id,issued_by,fingerprint)
 VALUES(recipient,m.club_id,m.id,actor,sha256(convert_to(recipient::text||':'||m.id::text||':'||p_code,'UTF8')));
 RETURN true;
END $$;

CREATE FUNCTION snoop_private.claim_socio_invitation(p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_user uuid:=auth.uid(); m public.members; candidate snoop_private.socio_invitations;
BEGIN
 IF v_user IS NULL OR p_code IS NULL OR p_code !~ '^[0-9]{6}$' OR EXISTS(
   SELECT FROM public.user_roles WHERE user_id=v_user) THEN RETURN false; END IF;
 SELECT * INTO candidate FROM snoop_private.socio_invitations
 WHERE target=v_user AND consumed_at IS NULL AND revoked_at IS NULL AND issued_at>now()-interval '10 minutes';
 IF NOT FOUND OR candidate.fingerprint<>sha256(convert_to(v_user::text||':'||candidate.member_id::text||':'||p_code,'UTF8'))
 THEN RETURN false; END IF;
 SELECT * INTO m FROM public.members WHERE id=candidate.member_id AND club_id=candidate.club_id FOR UPDATE;
 IF NOT FOUND OR NOT snoop_private.member_ready(m) OR NOT EXISTS(
   SELECT FROM auth.users WHERE id=v_user AND email_confirmed_at IS NOT NULL AND lower(email)=lower(btrim(m.email))
 ) OR NOT EXISTS(SELECT FROM public.clubs WHERE id=m.club_id AND active
    AND (subscription_expires_at IS NULL OR subscription_expires_at>now()))
 THEN RETURN false; END IF;
 PERFORM 1 FROM snoop_private.socio_invitations WHERE id=candidate.id AND consumed_at IS NULL AND revoked_at IS NULL
  AND issued_at>now()-interval '10 minutes' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO public.socio_membership_links(auth_user_id,club_id,member_id,status,verified_at)
 VALUES(v_user,m.club_id,m.id,'verified',now()) ON CONFLICT(club_id,member_id) DO NOTHING;
 IF NOT EXISTS(SELECT FROM public.socio_membership_links WHERE auth_user_id=v_user
   AND club_id=m.club_id AND member_id=m.id AND status='verified' AND revoked_at IS NULL) THEN RETURN false; END IF;
 UPDATE snoop_private.socio_invitations SET consumed_at=now() WHERE id=candidate.id;
 RETURN true;
END $$;
-- The installed pilot already exposes this exact signature. Keep the same
-- function OID and dependent objects, then enforce the grants below.
CREATE OR REPLACE FUNCTION public.socio_issue_member_claim_from_auth(p_club_id uuid,p_member_id uuid,p_code text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT snoop_private.issue_socio_invitation(p_club_id,p_member_id,p_code)
$$;
CREATE FUNCTION public.socio_claim_verified_invitation(p_code text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT snoop_private.claim_socio_invitation(p_code)
$$;
REVOKE ALL ON FUNCTION snoop_private.issue_socio_invitation(uuid,uuid,text),
 snoop_private.claim_socio_invitation(text),public.socio_issue_member_claim_from_auth(uuid,uuid,text),
 public.socio_claim_verified_invitation(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION snoop_private.issue_socio_invitation(uuid,uuid,text),
 snoop_private.claim_socio_invitation(text),public.socio_issue_member_claim_from_auth(uuid,uuid,text),
 public.socio_claim_verified_invitation(text) TO authenticated;

-- Keep the existing staff-card challenge, but bind it to a confirmed, non-staff owner too.
CREATE FUNCTION snoop_private.require_card_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF new.status='verified' AND NOT EXISTS(
  SELECT FROM public.members m JOIN auth.users u ON u.id=new.auth_user_id
  JOIN public.clubs c ON c.id=m.club_id
  WHERE m.id=new.member_id AND m.club_id=new.club_id AND snoop_private.member_ready(m)
   AND c.active AND (c.subscription_expires_at IS NULL OR c.subscription_expires_at>now())
   AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=lower(btrim(m.email))
   AND NOT EXISTS(SELECT FROM public.user_roles WHERE user_id=u.id)
 ) THEN RAISE EXCEPTION 'No se pudo verificar el titular' USING ERRCODE='42501'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION snoop_private.require_card_owner() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snoop_verified_card_owner BEFORE INSERT OR UPDATE ON public.socio_membership_links
 FOR EACH ROW EXECUTE FUNCTION snoop_private.require_card_owner();
NOTIFY pgrst,'reload schema';
COMMIT;
