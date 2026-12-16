-- Stock is stored in thousandths. Keep prices in euros with two decimals.
-- Apply after the optional inventory/expense modules, when present.
begin;

create or replace function public.save_administrative_product(p_id uuid,p_values jsonb)
returns uuid language plpgsql security definer set search_path='' as $catalog$
declare
  c uuid:=public.current_club_id();
  old_stock numeric;
  new_stock numeric:=(p_values->>'stock')::numeric;
  pid uuid;
  category uuid:=(p_values->>'category_id')::uuid;
  label text:=trim(p_values->>'name');
  buy numeric:=(p_values->>'buy_price')::numeric;
  sell numeric:=(p_values->>'sell_price')::numeric;
  unit text;
begin
  if auth.uid() is null or c is null or not public.can_manage_snoop_catalog(c) then
    raise exception 'Catálogo no autorizado' using errcode='42501';
  end if;
  if label is null or length(label) not between 1 and 120
     or new_stock is null or new_stock not between 0 and 99999999.999 or new_stock<>round(new_stock,3)
     or buy is null or buy not between 0 and 99999999.99 or buy<>round(buy,2)
     or sell is null or sell not between 0 and 99999999.99 or sell<>round(sell,2) then
    raise exception 'Datos de catálogo no válidos' using errcode='22023';
  end if;
  if p_id is not null then
    select stock into old_stock from public.products where id=p_id and club_id=c for update;
    if not found then raise exception 'Catálogo no autorizado' using errcode='42501'; end if;
    if new_stock is distinct from old_stock then
      raise exception 'Usa Corregir stock para registrar una rectificación con motivo' using errcode='22023';
    end if;
  end if;
  select unit_type into unit from public.product_categories where id=category and club_id=c for share;
  if not found then
    raise exception 'Categoría de otro club o inexistente' using errcode='22023';
  end if;
  if unit='unit' and new_stock<>trunc(new_stock) then
    raise exception 'La cantidad debe ser un número entero de unidades' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.products(club_id,category_id,name,stock,buy_price,sell_price,strain,notes)
    values(c,category,label,new_stock,buy,sell,nullif(p_values->>'strain','')::public.strain_type,p_values->>'notes')
    returning id into pid;
    if new_stock>0 then
      insert into public.stock_movements(club_id,product_id,delta,reason,notes,created_by)
      values(c,pid,new_stock,'initial_stock','Ajuste administrativo',auth.uid());
    end if;
  else
    update public.products set category_id=category,name=label,buy_price=buy,sell_price=sell,
      strain=nullif(p_values->>'strain','')::public.strain_type,notes=p_values->>'notes'
      where id=p_id and club_id=c returning id into pid;
  end if;
  return pid;
end $catalog$;
revoke all on function public.save_administrative_product(uuid,jsonb) from public,anon;
grant execute on function public.save_administrative_product(uuid,jsonb) to authenticated;

create or replace function public.adjust_administrative_stock(
  p_id uuid,p_delta numeric,p_expected numeric,p_notes text
) returns numeric language plpgsql security definer set search_path='' as $adjust$
declare
  c uuid:=public.current_club_id();
  before_stock numeric;
  after_stock numeric;
  unit text;
begin
  if auth.uid() is null or c is null or not public.can_manage_snoop_catalog(c) then
    raise exception 'Inventario no autorizado' using errcode='42501';
  end if;
  select p.stock,k.unit_type into before_stock,unit from public.products p
    join public.product_categories k on k.id=p.category_id and k.club_id=p.club_id
    where p.id=p_id and p.club_id=c for update of p for share of k;
  if not found then raise exception 'Inventario no autorizado' using errcode='42501'; end if;
  if before_stock is distinct from p_expected then
    raise exception 'Stock modificado por otro operador: recarga y confirma de nuevo' using errcode='40001';
  end if;
  if p_delta is null or p_delta=0 or abs(p_delta)>1000000 or p_delta<>round(p_delta,3)
     or nullif(btrim(p_notes),'') is null then
    raise exception 'Cantidad o motivo no válido' using errcode='22023';
  end if;
  after_stock:=before_stock+p_delta;
  if after_stock not between 0 and 99999999.999 or (unit='unit' and after_stock<>trunc(after_stock)) then
    raise exception 'Stock no válido' using errcode='22023';
  end if;
  update public.products set stock=after_stock where id=p_id and club_id=c;
  insert into public.stock_movements(club_id,product_id,delta,reason,notes,created_by)
    values(c,p_id,p_delta,'administrative_adjustment',left(p_notes,1000),auth.uid());
  return after_stock;
end $adjust$;
revoke all on function public.adjust_administrative_stock(uuid,numeric,numeric,text) from public,anon;
grant execute on function public.adjust_administrative_stock(uuid,numeric,numeric,text) to authenticated;

-- Optional modules retain their original grants. A retry belongs to exactly
-- one operator and one payload. Validation precedes both writes and replays.
do $modules$
begin
if to_regprocedure('public.snoop_transfer_stock(uuid,numeric,text,text,uuid)') is not null then
create or replace function public.snoop_transfer_stock(
 p_product_id uuid,p_quantity numeric,p_from text,p_to text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $transfer$
declare c uuid; v_total numeric; v_unit text; v_from numeric; v_to numeric; existing public.snoop_stock_transfers;
begin
 c:=public.current_club_id();
 if auth.uid() is null or c is null or not public.can_manage_snoop_catalog(c)
 then raise exception 'Transferencia no autorizada' using errcode='42501'; end if;
 if p_request_id is null or p_from is null or p_to is null or p_quantity is null or p_quantity<=0 or p_quantity>1000000
  or p_quantity<>round(p_quantity,3) or p_from not in ('almacen','dispensario')
  or p_to not in ('almacen','dispensario') or p_from=p_to
 then raise exception 'Transferencia no válida' using errcode='22023'; end if;
 select p.stock,k.unit_type into v_total,v_unit from public.products p
 join public.product_categories k on k.id=p.category_id and k.club_id=p.club_id
 where p.id=p_product_id and p.club_id=c and p.active for update of p for share of k;
 if not found then raise exception 'Producto no disponible' using errcode='42501'; end if;
 if v_unit='unit' and p_quantity<>trunc(p_quantity) then
  raise exception 'Traslada unidades enteras' using errcode='22023';
 end if;
 select * into existing from public.snoop_stock_transfers where club_id=c and request_id=p_request_id;
 if found then
  if existing.created_by=auth.uid() and existing.product_id=p_product_id and existing.quantity=p_quantity
   and existing.from_location=p_from and existing.to_location=p_to then
    return jsonb_build_object('id',existing.id,'status','already_applied');
  end if;
  raise exception 'Solicitud reutilizada con otros datos' using errcode='23505';
 end if;
 insert into public.snoop_stock_locations(club_id,product_id,location,quantity)
 values(c,p_product_id,'almacen',0),(c,p_product_id,'dispensario',0)
 on conflict do nothing;
 update public.snoop_stock_locations set quantity=quantity-p_quantity
 where club_id=c and product_id=p_product_id and location=p_from and quantity>=p_quantity
 returning quantity into v_from;
 if not found then raise exception 'Cantidad insuficiente en origen' using errcode='23514'; end if;
 update public.snoop_stock_locations set quantity=quantity+p_quantity
 where club_id=c and product_id=p_product_id and location=p_to returning quantity into v_to;
 insert into public.snoop_stock_transfers(club_id,product_id,request_id,from_location,to_location,quantity,created_by)
 values(c,p_product_id,p_request_id,p_from,p_to,p_quantity,auth.uid()) returning * into existing;
 return jsonb_build_object('id',existing.id,'status','applied','from',v_from,'to',v_to,'total',v_total);
end $transfer$;
end if;

if to_regprocedure('public.snoop_create_product_located(jsonb,text,uuid)') is not null then
create or replace function public.snoop_create_product_located(
 p_values jsonb,p_destination text,p_request_id uuid
) returns uuid language plpgsql security definer set search_path='' as $located$
declare c uuid; v_product uuid; v_initial numeric; v_previous public.snoop_located_product_requests;
begin
 c:=public.current_club_id();
 if auth.uid() is null or c is null or not public.can_manage_snoop_catalog(c)
 then raise exception 'Inventario no autorizado' using errcode='42501';end if;
 if p_request_id is null or p_destination is null or p_destination not in ('almacen','dispensario') or
  p_values is null or jsonb_typeof(p_values)<>'object'
 then raise exception 'Ubicación o solicitud no válida' using errcode='22023';end if;
 v_initial:=(p_values->>'stock')::numeric;
 if v_initial is null or v_initial<0 or v_initial>1000000 or v_initial<>round(v_initial,3)
 then raise exception 'Cantidad inicial no válida' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(c::text||p_request_id::text,0));
 select * into v_previous from public.snoop_located_product_requests where club_id=c and request_id=p_request_id;
 if found then
   if v_previous.created_by=auth.uid() and v_previous.destination=p_destination and v_previous.payload=p_values
   then return v_previous.product_id;end if;
   raise exception 'Solicitud reutilizada con distintos datos' using errcode='23505';
 end if;
 v_product:=public.save_administrative_product(null,p_values);
 if p_destination='almacen' and v_initial>0 then
   perform public.snoop_transfer_stock(v_product,v_initial,'dispensario','almacen',p_request_id);
 end if;
 insert into public.snoop_located_product_requests(club_id,request_id,product_id,destination,payload,created_by)
 values(c,p_request_id,v_product,p_destination,p_values,auth.uid());
 return v_product;
end $located$;
end if;

-- Clients cannot invent audit timestamps or an annulment while creating a
-- record. The original RLS policies still enforce club and author identity.
if to_regclass('public.snoop_expenses') is not null then
  revoke insert on public.snoop_expenses from authenticated;
  grant insert(id,club_id,request_id,supplier_id,category,description,amount_cents,payment_method,occurred_on,created_by)
    on public.snoop_expenses to authenticated;
end if;
if to_regclass('public.snoop_purchases') is not null then
  revoke insert on public.snoop_purchases from authenticated;
  grant insert(id,club_id,request_id,supplier_id,reference,description,amount_cents,status,created_by)
    on public.snoop_purchases to authenticated;
  create policy snoop_purchase_initial_status on public.snoop_purchases
    as restrictive for insert to authenticated with check (status='pendiente');
end if;
if to_regclass('public.snoop_suppliers') is not null then
  revoke insert on public.snoop_suppliers from authenticated;
  grant insert(id,club_id,name,contact,notes,created_by) on public.snoop_suppliers to authenticated;
end if;
end $modules$;
notify pgrst,'reload schema';
commit;
