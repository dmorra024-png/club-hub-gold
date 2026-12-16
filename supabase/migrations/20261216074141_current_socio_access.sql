-- An invitation proves a link at one instant. Each later card/wallet read
-- must still belong to an active adult in an authorized, current club.
BEGIN;
CREATE FUNCTION snoop_private.socio_access_current(p_club uuid,p_member uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
  SELECT FROM public.socio_membership_links l
  JOIN public.members m ON m.id=l.member_id AND m.club_id=l.club_id
  JOIN public.clubs c ON c.id=l.club_id
  JOIN auth.users u ON u.id=l.auth_user_id
  WHERE l.auth_user_id=auth.uid() AND l.club_id=p_club AND l.member_id=p_member
    AND l.status='verified' AND l.revoked_at IS NULL
    AND NOT EXISTS(SELECT FROM public.user_roles WHERE user_id=u.id)
    AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=lower(btrim(m.email))
    AND c.active AND (c.subscription_expires_at IS NULL OR c.subscription_expires_at>now())
    AND snoop_private.member_ready(m)
 )
$$;
REVOKE ALL ON FUNCTION snoop_private.socio_access_current(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION snoop_private.socio_access_current(uuid,uuid) TO authenticated;
-- Restrictive policies only narrow the existing policies, never grant new rows.
CREATE POLICY snoop_card_still_valid ON public.socio_member_cards AS RESTRICTIVE
 FOR SELECT TO authenticated USING(snoop_private.socio_access_current(club_id,member_id));
CREATE POLICY snoop_wallet_still_valid ON public.socio_wallet_accounts AS RESTRICTIVE
 FOR SELECT TO authenticated USING(public.can_operate_club(club_id,'use_cash')
  OR snoop_private.socio_access_current(club_id,member_id));
CREATE POLICY snoop_wallet_entries_still_valid ON public.socio_wallet_ledger AS RESTRICTIVE
 FOR SELECT TO authenticated USING(public.can_operate_club(club_id,'use_cash')
  OR public.can_operate_club(club_id,'view_reports') OR snoop_private.socio_access_current(club_id,member_id));
-- The digital card exists independently of Monedero. Only an enabled
-- wallet can provision an account, with an initial balance of zero.
-- Changing a fee or renewing a membership must never erase a balance or lift a revocation.
CREATE OR REPLACE FUNCTION public.socio_wallet_sync_member_on_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE club_name text; enable_wallet boolean;
BEGIN
 IF new.registration_pending OR NOT snoop_private.adult(new.birth_date) THEN RETURN new; END IF;
 SELECT c.name,coalesce(w.enabled,false) INTO club_name,enable_wallet
 FROM public.clubs c LEFT JOIN public.socio_club_wallet_settings w ON w.club_id=c.id
 WHERE c.id=new.club_id AND c.active
 AND (c.subscription_expires_at IS NULL OR c.subscription_expires_at>now());
 IF NOT FOUND OR NOT snoop_private.member_ready(new) THEN RETURN new; END IF;
 INSERT INTO public.socio_member_cards(club_id,member_id,club_name,member_number,active,wallet_enabled)
 VALUES(new.club_id,new.id,club_name,new.member_number,true,enable_wallet)
 ON CONFLICT(club_id,member_id) DO UPDATE SET
  club_name=excluded.club_name,member_number=excluded.member_number,
  wallet_enabled=excluded.wallet_enabled,updated_at=now()
 WHERE public.socio_member_cards.active AND public.socio_member_cards.revoked_at IS NULL;
 IF FOUND AND enable_wallet THEN
  INSERT INTO public.socio_wallet_accounts(club_id,member_id,balance_cents)
  VALUES(new.club_id,new.id,0) ON CONFLICT(club_id,member_id) DO NOTHING;
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.socio_wallet_sync_member_on_change() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER socio_wallet_member_auto_sync
 AFTER INSERT OR UPDATE OF registration_pending,expires_at,member_number,avalador_member_id,birth_date,
  dni_photo_path,signature_path,contract_signed_at,contract_version ON public.members
 FOR EACH ROW EXECUTE FUNCTION public.socio_wallet_sync_member_on_change();
COMMIT;
