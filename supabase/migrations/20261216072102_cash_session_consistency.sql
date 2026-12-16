-- Persist the drawer chosen at the time of collection. Old receipts remain
-- untouched, and reports can distinguish them from new out-of-session fees.
begin;
alter table public.membership_receipts
  add column cash_session_id uuid,
  add column session_captured boolean not null default false,
  add constraint membership_receipt_session_club foreign key (cash_session_id,club_id)
    references public.cash_sessions(id,club_id) on delete restrict;
create index membership_receipt_session on public.membership_receipts(cash_session_id,club_id)
  where cash_session_id is not null;

create function public.snoop_capture_fee_session()
returns trigger language plpgsql set search_path='' as $fee$
begin
  -- Trusted historical imports preserve their own timestamps. Operational
  -- receipts are always written by the authenticated, authorized receipt RPC.
  if auth.uid() is not null then
    select s.id into new.cash_session_id from public.cash_sessions s
      where s.user_id=new.recorded_by and s.club_id=new.club_id
        and s.status='open' and s.closed_at is null
      order by s.opened_at desc limit 1 for share;
    new.session_captured:=true;
    new.recorded_at:=clock_timestamp();
  end if;
  return new;
end $fee$;
revoke all on function public.snoop_capture_fee_session() from public,anon,authenticated;
create trigger snoop_capture_fee_session before insert on public.membership_receipts
  for each row execute function public.snoop_capture_fee_session();

-- Use the time at assignment, after waiting for a simultaneous close, instead
-- of the start time of a potentially long transaction.
create or replace function public.tg_orders_assign_cash_session()
returns trigger language plpgsql set search_path='' as $session$
begin
  if new.cash_session_id is null then
    select s.id into new.cash_session_id from public.cash_sessions s
      where s.user_id=coalesce(new.created_by,auth.uid()) and s.club_id=new.club_id
        and s.status='open' and s.closed_at is null
      order by s.opened_at desc limit 1 for share;
  end if;
  if auth.uid() is not null then new.created_at:=clock_timestamp(); end if;
  return new;
end $session$;
revoke all on function public.tg_orders_assign_cash_session() from public,anon,authenticated;

-- Keep the same close audit on installations with or without the pilot trigger.
alter table public.cash_sessions add column if not exists closed_by uuid
  references auth.users(id) on delete set null;
create or replace function public.snoop_cash_session_audit()
returns trigger language plpgsql security definer set search_path='' as $audit$
begin
  if auth.uid() is null or new.club_id is distinct from public.current_club_id()
     or not public.can_operate_club(new.club_id,'use_cash') then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  if tg_op='INSERT' then
    if new.user_id is distinct from auth.uid() or new.status is distinct from 'open'
       or new.closing_cash_cents is not null then
      raise exception 'Invalid session owner/state' using errcode='22023';
    end if;
    new.opened_at:=clock_timestamp();
    new.created_at:=new.opened_at;
    new.closed_at:=null;
    new.closed_by:=null;
  else
    if row(new.id,new.user_id,new.club_id,new.created_at,new.opened_at,new.opening_cash_cents)
         is distinct from row(old.id,old.user_id,old.club_id,old.created_at,old.opened_at,old.opening_cash_cents)
       or old.status='closed' then
      raise exception 'Session history is immutable' using errcode='42501';
    end if;
    if new.status='closed' then
      if new.closing_cash_cents is null or new.closing_cash_cents<0 then
        raise exception 'Missing closing amount' using errcode='22023';
      end if;
      new.closed_at:=clock_timestamp();
      new.closed_by:=auth.uid();
    else
      if new.closing_cash_cents is not null then
        raise exception 'Cannot set a closing amount on an open drawer' using errcode='22023';
      end if;
      new.closed_at:=null;
      new.closed_by:=null;
    end if;
  end if;
  return new;
end $audit$;
revoke all on function public.snoop_cash_session_audit() from public,anon,authenticated;
create or replace trigger snoop_cash_session_audit before insert or update on public.cash_sessions
  for each row execute function public.snoop_cash_session_audit();
revoke delete,truncate on public.cash_sessions from public,anon,authenticated;

-- Topups take the drawer lock before the wallet account lock. Taking those
-- locks in reverse order when voiding caused a deadlock with a new topup.
do $optional$
begin
if to_regprocedure('public.socio_wallet_void_topup(uuid,uuid,uuid,text,text,boolean)') is not null then
CREATE OR REPLACE FUNCTION public.socio_wallet_void_topup(
 p_topup_id uuid,p_cash_session_id uuid,p_operation_id uuid,
 p_reason text,p_refund_method text,p_refund_confirmed boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $wallet$
DECLARE v_actor uuid:=(select auth.uid());
 v_club uuid:=public.current_club_id();
 v_original public.socio_wallet_ledger%rowtype;
 v_account bigint;
 v_balance bigint;
 v_existing public.socio_wallet_ledger%rowtype;
 v_authorized boolean;
 v_drawer_open boolean;
BEGIN
 IF v_actor IS NULL OR v_club IS NULL OR p_topup_id IS NULL OR p_cash_session_id IS NULL
  OR p_operation_id IS NULL OR p_refund_confirmed IS DISTINCT FROM true
  OR p_refund_method NOT IN ('cash','card','transfer')
  OR length(trim(coalesce(p_reason,'')))<5 OR length(p_reason)>2000
 THEN RAISE EXCEPTION 'WALLET_VOID_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT public.can_operate_club(v_club,'manage_members')
    OR NOT public.can_operate_club(v_club,'use_cash')
 THEN RAISE EXCEPTION 'WALLET_VOID_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_original FROM public.socio_wallet_ledger
  WHERE id=p_topup_id AND club_id=v_club AND kind='topup'
    AND delta_cents>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'WALLET_TOPUP_NOT_FOUND' USING ERRCODE='23514'; END IF;
 v_authorized:=public.is_current_user_club_admin(v_club) OR v_original.actor_id=v_actor;
 IF NOT v_authorized THEN RAISE EXCEPTION 'WALLET_VOID_NOT_OWNER' USING ERRCODE='42501'; END IF;
 -- Preserve safe replay of a committed void even after this drawer closes.
 SELECT status='open' AND closed_at IS NULL INTO v_drawer_open
  FROM public.cash_sessions
  WHERE id=p_cash_session_id AND club_id=v_club AND user_id=v_actor FOR UPDATE;
 SELECT balance_cents INTO v_account FROM public.socio_wallet_accounts
  WHERE club_id=v_club AND member_id=v_original.member_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'WALLET_ACCOUNT_NOT_FOUND' USING ERRCODE='23514'; END IF;
 SELECT * INTO v_existing FROM public.socio_wallet_ledger WHERE operation_id=p_operation_id;
 IF FOUND THEN
  IF v_existing.kind='topup_reversal' AND v_existing.club_id=v_club
    AND v_existing.reversal_of=v_original.operation_id
    AND v_existing.delta_cents=-v_original.delta_cents
    AND v_existing.payment_method=p_refund_method
    AND v_existing.cash_session_id=p_cash_session_id
    AND v_existing.actor_id=v_actor
    AND v_existing.label=('Anulación recarga: '||trim(p_reason))
  THEN RETURN jsonb_build_object('status','duplicate','topupId',p_topup_id,'operationId',p_operation_id,'balanceCents',v_existing.balance_after_cents);
  END IF;
  RAISE EXCEPTION 'WALLET_VOID_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
 END IF;
 IF EXISTS (SELECT 1 FROM public.socio_wallet_ledger
   WHERE kind='topup_reversal' AND reversal_of=v_original.operation_id)
 THEN RAISE EXCEPTION 'WALLET_TOPUP_ALREADY_VOIDED' USING ERRCODE='23505'; END IF;
 -- Refunds are documented only after operator confirms money was returned
 -- independently: POS and transfers are recorded, never initiated.
 IF v_drawer_open IS DISTINCT FROM true THEN RAISE EXCEPTION 'WALLET_REFUND_CASH_NOT_OPEN' USING ERRCODE='23514'; END IF;
 IF v_account<v_original.delta_cents
 THEN RAISE EXCEPTION 'WALLET_CREDITS_ALREADY_USED' USING ERRCODE='23514'; END IF;
 v_balance:=v_account-v_original.delta_cents;
 UPDATE public.socio_wallet_accounts
  SET balance_cents=v_balance,updated_at=now()
  WHERE club_id=v_club AND member_id=v_original.member_id;
 INSERT INTO public.socio_wallet_ledger(
  club_id,member_id,operation_id,kind,cash_session_id,reversal_of,
  actor_id,delta_cents,balance_after_cents,label,payment_method
 ) VALUES (
  v_club,v_original.member_id,p_operation_id,'topup_reversal',
  p_cash_session_id,v_original.operation_id,v_actor,
  -v_original.delta_cents,v_balance,'Anulación recarga: '||trim(p_reason),p_refund_method
 );
 RETURN jsonb_build_object('status','applied','topupId',p_topup_id,'operationId',p_operation_id,
  'balanceCents',v_balance,'refundCents',v_original.delta_cents);
END
$wallet$;
REVOKE ALL ON FUNCTION public.socio_wallet_void_topup(uuid,uuid,uuid,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.socio_wallet_void_topup(uuid,uuid,uuid,text,text,boolean) TO authenticated;

end if;
end $optional$;
notify pgrst,'reload schema';
commit;
