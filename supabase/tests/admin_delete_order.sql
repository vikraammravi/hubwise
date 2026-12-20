-- Rollback-only checks for 202612130002_admin_delete_order.sql. Uses Aaha's own accounts with temporary rows.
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
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Admin delete A (rolled back)',category,unit,10,4,true,false) returning id into a;
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Admin delete B (rolled back)',category,unit,2,50,true,true) returning id into b;
  perform set_config('t.business',business::text,true); perform set_config('t.admin',admin::text,true); perform set_config('t.manager',manager::text,true);
  perform set_config('t.branch',branch::text,true); perform set_config('t.other',other::text,true); perform set_config('t.a',a::text,true); perform set_config('t.b',b::text,true);
end; $$;

set local role authenticated;

do $$
declare admin uuid:=current_setting('t.admin'); manager uuid:=current_setting('t.manager'); b uuid:=current_setting('t.b');
  o uuid; step text; lines jsonb;
begin
  -- Submitted, Preparing, Ready and Cancelled orders go at once; b starts and ends at 50.
  foreach step in array array['SUBMITTED','PREPARING','READY','CANCELLED'] loop
    o:=gen_random_uuid();
    perform pg_temp.act_as(manager);
    perform public.create_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',5)));
    perform pg_temp.refused(format('select public.delete_order_as_admin(%L)',o),'Only an active admin%');
    perform pg_temp.act_as(admin);
    if step in ('PREPARING','READY') then update public.orders set status='PREPARING' where id=o; end if;
    if step='READY' then
      update public.orders set status='READY' where id=o;
      if (select available_stock from public.catalog_items where id=b)<>45 then raise exception 'Ready did not deduct stock'; end if;
    end if;
    if step='CANCELLED' then update public.orders set status='CANCELLED' where id=o; end if;
    perform pg_temp.refused(format('select public.delete_order_as_admin(%L,%L)',o,repeat('x',1001)),'Use a reason%');
    perform public.delete_order_as_admin(o,' Duplicate ');
    if exists(select 1 from public.orders where id=o) or exists(select 1 from public.order_lines where order_id=o) then raise exception '% order was not removed',step; end if;
    if (select available_stock from public.catalog_items where id=b)<>50 then raise exception 'Deleting a % order left the wrong stock',step; end if;
    if not exists(select 1 from public.order_deletions where order_id=o and status=step and requested_by=admin and approved_by=admin and reason='Duplicate') then raise exception '% deletion was not recorded',step; end if;
    perform pg_temp.refused(format('select public.delete_order_as_admin(%L)',o),'Order not found%');
  end loop;

  -- A partly filled order returns what was prepared, not what was ordered.
  o:=gen_random_uuid();
  perform pg_temp.act_as(manager);
  perform public.create_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',5)));
  perform pg_temp.act_as(admin);
  update public.orders set status='PREPARING' where id=o;
  update public.order_lines set fulfilled_quantity=3 where order_id=o;
  update public.orders set status='READY' where id=o;
  if (select available_stock from public.catalog_items where id=b)<>47 then raise exception 'Partly filled order deducted the wrong stock'; end if;
  perform public.delete_order_as_admin(o);
  if (select available_stock from public.catalog_items where id=b)<>50 then raise exception 'Partly filled order returned the wrong stock'; end if;

  -- An open delete request is answered in its own panel.
  o:=gen_random_uuid();
  perform pg_temp.act_as(manager);
  perform public.create_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',5)));
  perform pg_temp.act_as(admin);
  update public.orders set status='PREPARING' where id=o; update public.orders set status='READY' where id=o;
  perform pg_temp.act_as(manager);
  perform public.request_order_delete(o,'Twice');
  perform pg_temp.act_as(admin);
  perform pg_temp.refused(format('select public.delete_order_as_admin(%L)',o),'The branch asked%');
  perform public.review_order_delete(o,false);

  -- A pickup change waiting for approval, and a completed order, both stay.
  perform pg_temp.act_as(manager);
  select jsonb_agg(jsonb_build_object('line_id',id,'quantity',6)) into lines from public.order_lines where order_id=o;
  perform public.submit_pickup_with_date(o,lines,'One more',false,current_date);
  perform pg_temp.act_as(admin);
  perform pg_temp.refused(format('select public.delete_order_as_admin(%L)',o),'Finish the open pickup%');
  perform public.review_pickup((select id from public.pickup_requests where order_id=o and status='PENDING'),true);
  if (select status::text from public.orders where id=o)<>'COMPLETED' then raise exception 'Pickup did not complete the order'; end if;
  perform pg_temp.refused(format('select public.delete_order_as_admin(%L)',o),'Completed%');
end; $$;
reset role;

-- Another business's order is out of reach.
do $$
declare admin uuid:=current_setting('t.admin'); other_business uuid:=gen_random_uuid(); other_branch uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
begin
  perform pg_temp.act_as(admin);
  insert into public.businesses(id,slug,name,status,isolation_ready) values(other_business,'delete-test-'||other_business::text,'Delete test (rolled back)','active',true);
  insert into public.locations(id,name,is_central,business_id) values(other_branch,'Delete test',false,other_business);
  insert into public.orders(id,order_number,location_id,created_by,business_id) values(o,-2147483222,other_branch,admin,other_business);
  execute 'set local role authenticated';
  perform pg_temp.refused(format('select public.delete_order_as_admin(%L)',o),'Order not found%');
  execute 'reset role';
  if not exists(select 1 from public.orders where id=o) then raise exception 'Another business lost its order'; end if;
end; $$;
do $$ begin
  if has_function_privilege('anon','public.delete_order_as_admin(uuid,text)','execute') then raise exception 'Deleting is callable without signing in'; end if;
end; $$;
rollback;
select 'Admin order deletion checks passed; all changes rolled back' as result;
