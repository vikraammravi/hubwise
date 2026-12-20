-- Rollback-only checks for 202612130003_lighter_order_admin.sql. Temporary rows in Aaha's own business.
begin;
set local timezone = 'America/Toronto';

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end; $$;
-- Runs a statement and fails unless it is refused with the expected message.
create function pg_temp.refused(p_sql text, p_like text) returns void language plpgsql as $$
declare message text;
begin
  begin
    execute p_sql;
  exception when others then message := sqlerrm;
  end;
  if message is null then raise exception 'Allowed, expected "%": %', p_like, p_sql; end if;
  if message not like p_like then raise exception 'Refused with "%", expected "%": %', message, p_like, p_sql; end if;
end; $$;

do $$
declare business uuid; admin uuid; manager uuid; branch uuid; other uuid; a uuid; b uuid; category text; unit text;
begin
  select id into strict business from public.businesses where slug in ('aaha','ahaa');
  perform set_config('request.headers', jsonb_build_object('x-business-id', business)::text, true);
  select m.user_id into strict admin from public.business_memberships m join public.profiles p on p.id=m.user_id
    where m.business_id=business and m.role::text='CENTRAL_ADMIN' and m.status::text='active' and p.status::text='active' limit 1;
  select m.user_id, m.location_id into strict manager, branch from public.business_memberships m join public.profiles p on p.id=m.user_id
    where m.business_id=business and m.role::text='BRANCH_MANAGER' and m.status::text='active' and p.status::text='active'
      and not exists(select 1 from public.business_memberships x where x.user_id=m.user_id and x.business_id<>business) limit 1;
  select id into strict other from public.locations where business_id=business and not is_central and id<>branch limit 1;
  perform pg_temp.act_as(admin);
  select name into category from public.catalog_categories where business_id=business and is_active order by name limit 1;
  select name into unit from public.catalog_units where business_id=business and is_active order by name limit 1;
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Lighter A (rolled back)',category,unit,10,4,true,false) returning id into a;
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Lighter B (rolled back)',category,unit,2,50,true,true) returning id into b;
  perform set_config('t.business',business::text,true); perform set_config('t.admin',admin::text,true); perform set_config('t.manager',manager::text,true);
  perform set_config('t.branch',branch::text,true); perform set_config('t.other',other::text,true); perform set_config('t.a',a::text,true); perform set_config('t.b',b::text,true);
end; $$;

set local role authenticated;

-- Above stock: no review needed, straight to Ready, and the record stops at zero.
do $$
declare admin uuid:=current_setting('t.admin'); manager uuid:=current_setting('t.manager'); a uuid:=current_setting('t.a'); b uuid:=current_setting('t.b');
  big uuid:=gen_random_uuid(); two uuid:=gen_random_uuid(); ask uuid:=gen_random_uuid(); request uuid; o public.orders%rowtype; stamp timestamptz;
begin
  perform pg_temp.act_as(manager);
  perform public.create_branch_order(big,jsonb_build_array(jsonb_build_object('item_id',a,'quantity',10),jsonb_build_object('item_id',b,'quantity',5)));
  perform public.create_branch_order(two,jsonb_build_array(jsonb_build_object('item_id',a,'quantity',6)));
  perform public.create_branch_order(ask,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',60)));
  if (select count(*) from public.orders where id in (big,two,ask) and stock_review_status='PENDING')<>3 then raise exception 'Orders above stock lost their label'; end if;
  perform pg_temp.refused(format('update public.orders set status=%L where id=%L','READY',big),'Only%');

  perform pg_temp.act_as(admin);
  update public.orders set status='READY' where id=big;
  select * into o from public.orders where id=big;
  if o.status::text<>'READY' or o.stock_review_status is not null or o.stock_deducted_at is null or o.final_subtotal<>110 then raise exception 'Order above stock did not become Ready in one step'; end if;
  if (select available_stock from public.catalog_items where id=a)<>0 or (select available_stock from public.catalog_items where id=b)<>45 then raise exception 'Ready left the wrong stock'; end if;
  -- Preparing first keeps the label until Ready. Stock already at zero stays there.
  update public.orders set status='PREPARING' where id=two;
  if (select stock_review_status from public.orders where id=two) is distinct from 'PENDING' then raise exception 'Preparing removed the label'; end if;
  update public.orders set status='READY' where id=two;
  if (select available_stock from public.catalog_items where id=a)<>0 then raise exception 'Stock went below zero'; end if;

  -- An open delete request still comes first.
  update public.orders set status='PREPARING' where id=ask;
  perform pg_temp.act_as(manager);
  if public.request_order_delete(ask,'')<>'PENDING' then raise exception 'Preparing order was deleted without asking'; end if;
  perform pg_temp.act_as(admin);
  perform pg_temp.refused(format('update public.orders set status=%L where id=%L','READY',ask),'Answer the request%');

  -- The branch takes 12 of A (2 extra) and 4 of B at pickup; nothing changes until the admin approves.
  perform pg_temp.act_as(manager);
  if public.submit_pickup_with_date(big,(select jsonb_agg(jsonb_build_object('line_id',id,'quantity',case when item_id=a then 12 else 4 end)) from public.order_lines where order_id=big),'',true,(now() at time zone 'America/Toronto')::date)<>'PENDING' then raise exception 'Changed pickup skipped approval'; end if;
  select id into request from public.pickup_requests where order_id=big and status::text='PENDING';
  perform pg_temp.refused(format('select public.review_pickup(%L,true)',request),'Only an active admin%');
  perform pg_temp.act_as(admin);
  if public.review_pickup(request,true,'',(select jsonb_object_agg(order_line_id,true) from public.pickup_request_lines where request_id=request and pickup_quantity<prepared_quantity))<>'APPROVED' then raise exception 'Pickup was not approved'; end if;
  if (select (status::text,final_subtotal) from public.orders where id=big) is distinct from ('COMPLETED'::text,128::numeric) then raise exception 'Approved pickup total is wrong'; end if;
  if (select available_stock from public.catalog_items where id=a)<>0 or (select available_stock from public.catalog_items where id=b)<>46 then raise exception 'Approved pickup left the wrong stock'; end if;
end; $$;
rollback;
