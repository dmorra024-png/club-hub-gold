-- Additive. Run after the catalog migrations and any optional pilot modules
-- listed in tests/helpers/accounting-db.mjs. Never backfill payment methods.
begin;

alter table public.orders
  add column if not exists payment_method text,
  add column checkout_request_id uuid,
  add column checkout_fingerprint bytea;
create unique index snoop_order_request on public.orders(club_id, checkout_request_id)
  where checkout_request_id is not null;
alter table public.clubs add column if not exists max_merma_per_gram numeric(6,3)
  not null default 0.050 check (max_merma_per_gram between 0 and 0.500);

-- Order details, stock and money are written by one transaction. Allow the
-- existing SECURITY INVOKER annulment only its audited columns, when installed.
revoke insert, update, delete on public.orders, public.order_items from public, anon, authenticated;
do $guard$
begin
  if to_regprocedure('public.annul_financial_order(uuid,uuid,text)') is not null
     and exists (select 1 from pg_trigger where tgrelid='public.orders'::regclass
                 and tgname='snoop_record_financial_reversal' and tgenabled='O') then
    grant update(status, cancellation_reason) on public.orders to authenticated;
  end if;
  if to_regprocedure('public.create_order_with_items_and_payment(uuid,text,jsonb,text)') is not null then
    revoke all on function public.create_order_with_items_and_payment(uuid,text,jsonb,text)
      from public, anon, authenticated;
  end if;
end $guard$;

-- Serialize assignment with the actual close. An operator without an open
-- session still has an explicitly out-of-session receipt as in Caja.
create or replace function public.tg_orders_assign_cash_session()
returns trigger language plpgsql set search_path='' as $session$
begin
  if new.cash_session_id is null then
    select s.id into new.cash_session_id from public.cash_sessions s
      where s.user_id=coalesce(new.created_by,auth.uid()) and s.club_id=new.club_id
        and s.status='open' and s.closed_at is null
      order by s.opened_at desc limit 1 for share;
  end if;
  return new;
end $session$;
revoke all on function public.tg_orders_assign_cash_session() from public,anon,authenticated;

-- Internal entry point. Lock products by canonical UUID, independently of
-- cart order, and verify all economic inputs against the locked club catalog.
create or replace function public.create_order_with_items(_member_id uuid, _notes text, _items jsonb)
returns uuid language plpgsql security invoker set search_path='' as $order$
declare
  c uuid:=public.current_club_id();
  actor uuid:=auth.uid();
  sale uuid;
  item jsonb;
  product record;
  qty numeric;
  waste numeric;
  waste_limit numeric;
  price bigint;
  amount bigint;
  total bigint:=0;
begin
  if c is null or actor is null or not public.can_operate_club(c,'use_cash') then
    raise exception 'Club operation denied' using errcode='42501';
  end if;
  if jsonb_typeof(_items) is distinct from 'array' or jsonb_array_length(_items) not between 1 and 100
     or length(_notes)>2000 then
    raise exception 'Pedido no válido' using errcode='22023';
  end if;
  select max_merma_per_gram into waste_limit from public.clubs where id=c and active for share;
  if not found or waste_limit is null or waste_limit not between 0 and 0.500 then
    raise exception 'MERMA_SETTINGS_UNAVAILABLE' using errcode='23514';
  end if;
  perform 1 from public.members where id=_member_id and club_id=c for share;
  if not found then raise exception 'Club not authorized' using errcode='42501'; end if;

  insert into public.orders(member_id,notes,total_cents,created_by,club_id)
    values(_member_id,_notes,0,actor,c) returning id into sale;
  for item in select value from jsonb_array_elements(_items) order by (value->>'product_id')::uuid loop
    select p.id,p.name,p.sell_price,p.stock,k.unit_type::text as unit into product
      from public.products p join public.product_categories k
        on k.id=p.category_id and k.club_id=p.club_id
      where p.id=(item->>'product_id')::uuid and p.club_id=c and p.active and not k.archived
      for update of p for share of k;
    if not found then raise exception 'Producto no encontrado' using errcode='23514'; end if;
    qty:=(item->>'quantity')::numeric;
    waste:=coalesce((item->>'merma')::numeric,0);
    price:=round(product.sell_price*100)::bigint;
    amount:=(item->>'line_total_cents')::bigint;
    if qty is null or qty<=0 or qty>100000 or qty<>round(qty,3)
       or product.unit not in ('unit','gr') or (product.unit='unit' and qty<>trunc(qty))
       or item->>'unit_type' is distinct from product.unit
       or item->>'product_name' is distinct from product.name then
      raise exception 'Producto o cantidad no válidos' using errcode='22023';
    end if;
    if waste<0 or waste<>round(waste,3) or (product.unit<>'gr' and waste<>0)
       or waste>qty*waste_limit then
      raise exception 'MERMA_EXCEEDS_CLUB_LIMIT' using errcode='23514';
    end if;
    -- By weight: round to the nearest cent. By amount: the exact cents
    -- must map back to the same measured thousandths at this catalog price.
    if price is null or price<=0 or (item->>'unit_price_cents')::bigint is distinct from price
       or amount is null or amount<=0 or amount>2147483647
       or (amount<>round(price*qty) and
           (product.unit<>'gr' or round(amount::numeric/price,3)<>qty)) then
      raise exception 'ORDER_PRICE_MISMATCH' using errcode='23514';
    end if;
    total:=total+amount;
    if total>2147483647 then raise exception 'Importe excesivo' using errcode='22003'; end if;
    if product.stock<qty+waste then raise exception 'Stock insuficiente' using errcode='23514'; end if;
    update public.products set stock=stock-(qty+waste) where id=product.id and club_id=c;
    -- The location trigger applies this debit to dispensario and fails the
    -- entire order if the stock is only available in almacén.
    insert into public.stock_movements(club_id,product_id,delta,reason,notes,created_by)
      values(c,product.id,-(qty+waste),'sale',concat('Venta pedido ',sale,' · ',product.name),actor);
    insert into public.order_items(order_id,product_id,product_name,unit_type,quantity,
                                   unit_price_cents,line_total_cents,club_id)
      values(sale,product.id,product.name,product.unit,qty,price,amount,c);
  end loop;
  update public.orders set total_cents=total where id=sale and club_id=c;
  return sale;
end $order$;
revoke all on function public.create_order_with_items(uuid,text,jsonb) from public,anon,authenticated;

-- Idempotency binds the operation to the authenticated user and the exact
-- member, notes, cart and payment method. A retry never reopens a cancellation.
create function public.snoop_post_checked_order(
  member_id_arg uuid, notes_arg text, items_arg jsonb, method_arg text, request_arg uuid
) returns uuid language plpgsql security invoker set search_path='' as $checkout$
declare
  c uuid:=public.current_club_id();
  actor uuid:=auth.uid();
  signature bytea;
  previous public.orders;
  sale uuid;
  wallet_enabled boolean:=false;
begin
  if c is null or actor is null or not public.can_operate_club(c,'use_cash') then
    raise exception 'Club operation denied' using errcode='42501';
  end if;
  if request_arg is null or member_id_arg is null or method_arg is null
     or method_arg not in ('cash','card','transfer','wallet') then
    raise exception 'Pedido no válido' using errcode='22023';
  end if;
  signature:=sha256(convert_to(jsonb_build_array(actor,member_id_arg,notes_arg,items_arg,method_arg)::text,'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(c::text||request_arg::text,0));
  select * into previous from public.orders where club_id=c and checkout_request_id=request_arg for share;
  if found then
    if previous.checkout_fingerprint is distinct from signature or previous.status<>'completed' then
      raise exception 'Solicitud ya registrada con otros datos o anulada' using errcode='23505';
    end if;
    return previous.id;
  end if;
  -- The club lock also protects the first creation of a wallet setting.
  perform 1 from public.clubs where id=c and active for share;
  if not found then raise exception 'Club operation denied' using errcode='42501'; end if;
  if to_regclass('public.socio_club_wallet_settings') is not null then
    select enabled into wallet_enabled from public.socio_club_wallet_settings where club_id=c for share;
  end if;
  if coalesce(wallet_enabled,false)<>(method_arg='wallet') then
    raise exception 'Forma de pago no válida para este club' using errcode='23514';
  end if;
  sale:=public.create_order_with_items(member_id_arg,notes_arg,items_arg);
  update public.orders set payment_method=method_arg,checkout_request_id=request_arg,
                           checkout_fingerprint=signature
    where id=sale and club_id=c and created_by=actor and member_id=member_id_arg;
  if not found then raise exception 'Pedido sin verificar' using errcode='23514'; end if;
  return sale;
end $checkout$;
revoke all on function public.snoop_post_checked_order(uuid,text,jsonb,text,uuid)
  from public,anon,authenticated;

create function public.create_order_with_items_and_payment(
  _member_id uuid, _notes text, _items jsonb, _payment_method text, _request_id uuid
) returns uuid language plpgsql security definer set search_path='' as $paid$
begin
  if auth.uid() is null or _payment_method is null or _payment_method not in ('cash','card','transfer') then
    raise exception 'Método de pago no válido' using errcode='22023';
  end if;
  return public.snoop_post_checked_order(_member_id,_notes,_items,_payment_method,_request_id);
end $paid$;
revoke all on function public.create_order_with_items_and_payment(uuid,text,jsonb,text,uuid)
  from public,anon,authenticated;
grant execute on function public.create_order_with_items_and_payment(uuid,text,jsonb,text,uuid)
  to authenticated;

-- Optional wallet module. Expose only atomic operations when the full
-- settlement, cancellation and cash-evidence schema is installed.
create or replace function public.socio_create_wallet_order(
  p_member_id uuid,p_notes text,p_items jsonb,p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $wallet$
declare
  c uuid:=public.current_club_id();
  sale uuid;
  amount bigint;
  result jsonb;
begin
  if auth.uid() is null or c is null or not public.can_operate_club(c,'use_cash')
     or not public.can_operate_club(c,'manage_members') then
    raise exception 'WALLET_ORDER_FORBIDDEN' using errcode='42501';
  end if;
  sale:=public.snoop_post_checked_order(p_member_id,p_notes,p_items,'wallet',p_operation_id);
  select total_cents into amount from public.orders where id=sale and club_id=c;
  if not found or amount not between 1 and 10000000 then
    raise exception 'WALLET_ORDER_TOTAL_INVALID' using errcode='23514';
  end if;
  insert into public.socio_order_settlements(order_id,club_id,member_id,payment_method,amount_cents)
    values(sale,c,p_member_id,'wallet',amount) on conflict(order_id) do nothing;
  result:=public.socio_wallet_order_spend(c,p_member_id,sale,p_operation_id,amount);
  if coalesce(result->>'status','') not in ('applied','duplicate')
     or (result->>'operationId')::uuid is distinct from p_operation_id then
    raise exception 'WALLET_ORDER_DEBIT_UNVERIFIED' using errcode='23514';
  end if;
  return jsonb_build_object('orderId',sale,'amountCents',amount,
    'operationId',p_operation_id,'balanceCents',(result->>'balanceCents')::bigint,
    'status','applied','duplicate',result->>'status'='duplicate');
end $wallet$;
revoke all on function public.socio_create_wallet_order(uuid,text,jsonb,uuid)
  from public,anon,authenticated;

create function public.snoop_guard_money_refund()
returns trigger language plpgsql security invoker set search_path='' as $refund$
begin
  if exists (
    select 1 from public.financial_order_reversals r
    join public.socio_order_settlements p on p.club_id=r.club_id and p.order_id=r.order_id
    where r.id=new.reversal_id and r.club_id=new.club_id and p.payment_method='wallet'
  ) then
    raise exception 'Los créditos ya se devuelven al anular el pedido' using errcode='23514';
  end if;
  return new;
end $refund$;
revoke all on function public.snoop_guard_money_refund() from public,anon,authenticated;

do $modules$
begin
  if to_regclass('public.financial_order_refunds') is not null
     and to_regclass('public.socio_order_settlements') is not null then
    create trigger snoop_guard_money_refund before insert on public.financial_order_refunds
      for each row execute function public.snoop_guard_money_refund();
  end if;
  if to_regprocedure('public.socio_wallet_void_topup(uuid,uuid,uuid,text,text,boolean)') is not null then
    alter table public.socio_wallet_ledger add constraint snoop_void_requires_method
      check (kind<>'topup_reversal' or payment_method is not null) not valid;
    revoke all on function public.socio_wallet_topup(uuid,uuid,uuid,uuid,bigint)
      from public,anon,authenticated;
  end if;
  if to_regprocedure('public.socio_cancel_wallet_order(uuid,uuid,text,uuid)') is not null
     and to_regprocedure('public.socio_wallet_cash_evidence(timestamptz,timestamptz)') is not null
     and exists (select 1 from pg_trigger where tgrelid='public.orders'::regclass
                 and tgname='socio_wallet_cancel_commit_guard' and tgenabled='O')
     and exists (select 1 from pg_trigger where tgrelid='public.orders'::regclass
                 and tgname='snoop_restore_cancelled_order_stock' and tgenabled='O') then
    revoke all on function public.socio_wallet_order_spend(uuid,uuid,uuid,uuid,bigint)
      from public,anon,authenticated;
    revoke all on function public.socio_wallet_order_refund(uuid,uuid,uuid,uuid,uuid,bigint)
      from public,anon,authenticated;
    grant execute on function public.socio_create_wallet_order(uuid,text,jsonb,uuid),
      public.socio_cancel_wallet_order(uuid,uuid,text,uuid) to authenticated;
  end if;
end $modules$;
notify pgrst,'reload schema';
commit;
