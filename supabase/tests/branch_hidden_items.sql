-- Rollback-only checks for 202612140001_branch_hidden_items.sql. Temporary rows in Aaha's own business.
begin;
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end; $$;
create function pg_temp.refused(p_sql text, p_like text) returns void language plpgsql as $$
declare message text;
begin
  begin execute p_sql; exception when others then message := sqlerrm; end;
  if message is null then raise exception 'Allowed, expected "%": %', p_like, p_sql; end if;
  if message not like p_like then raise exception 'Refused with "%", expected "%": %', message, p_like, p_sql; end if;
end; $$;

do $$
declare business uuid; admin uuid; one record; two record; category text; unit text; a uuid; b uuid;
begin
  select id into strict business from public.businesses where slug in ('aaha','ahaa');
  perform set_config('request.headers', jsonb_build_object('x-business-id', business)::text, true);
  select user_id into strict admin from public.business_memberships where business_id=business and role::text='CENTRAL_ADMIN' and status::text='active' limit 1;
  select user_id,location_id into strict one from public.business_memberships where business_id=business and role::text='BRANCH_MANAGER' and status::text='active' order by user_id limit 1;
  select user_id,location_id into strict two from public.business_memberships where business_id=business and role::text='BRANCH_MANAGER' and status::text='active' and location_id<>one.location_id order by user_id limit 1;
  perform pg_temp.act_as(admin);
  select name into strict category from public.catalog_categories where business_id=business and is_active limit 1;
  select name into strict unit from public.catalog_units where business_id=business and is_active limit 1;
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Hidden A (rolled back)',category,unit,10,4,true,false) returning id into a;
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Hidden B (rolled back)',category,unit,10,4,true,false) returning id into b;
  perform set_config('t.admin',admin::text,true); perform set_config('t.one',one.user_id::text,true); perform set_config('t.two',two.user_id::text,true);
  perform set_config('t.one_branch',one.location_id::text,true); perform set_config('t.a',a::text,true); perform set_config('t.b',b::text,true);
end; $$;

set local role authenticated;
do $$
declare a uuid:=current_setting('t.a')::uuid; b uuid:=current_setting('t.b')::uuid; n integer;
begin
  -- A manager turns items off for their own branch; the branch is filled in for them.
  perform pg_temp.act_as(current_setting('t.one')::uuid);
  insert into public.branch_hidden_items(item_id) values(a),(b);
  if (select count(*) from public.branch_hidden_items where item_id in(a,b) and location_id=current_setting('t.one_branch')::uuid)<>2 then raise exception 'Own items were not turned off'; end if;
  perform pg_temp.refused(format('insert into public.branch_hidden_items(item_id) values(%L)',a),'%duplicate key%');
  perform pg_temp.refused(format('insert into public.branch_hidden_items(item_id,location_id) values(%L,%L)',a,current_setting('t.one_branch')),'permission denied%');
  perform pg_temp.refused('update public.branch_hidden_items set hidden_at=now()','permission denied%');
  perform pg_temp.refused(format('insert into public.branch_hidden_items(item_id) values(%L)',gen_random_uuid()),'%foreign key%');
  -- The item can still be ordered and read; only the branch's own list changes.
  if not exists(select 1 from public.catalog_items where id=a and is_active) then raise exception 'The catalog item changed'; end if;

  -- Another branch sees and changes nothing of it.
  perform pg_temp.act_as(current_setting('t.two')::uuid);
  if exists(select 1 from public.branch_hidden_items where item_id in(a,b)) then raise exception 'Another branch can read the list'; end if;
  delete from public.branch_hidden_items where item_id=a; get diagnostics n=row_count;
  if n<>0 then raise exception 'Another branch changed the list'; end if;
  insert into public.branch_hidden_items(item_id) values(a);

  -- The central kitchen does not manage it.
  perform pg_temp.act_as(current_setting('t.admin')::uuid);
  if exists(select 1 from public.branch_hidden_items) then raise exception 'The admin can read branch lists'; end if;
  perform pg_temp.refused(format('insert into public.branch_hidden_items(item_id) values(%L)',b),'%');

  -- Turning on again removes only this branch's choice.
  perform pg_temp.act_as(current_setting('t.one')::uuid);
  delete from public.branch_hidden_items where item_id=a; get diagnostics n=row_count;
  if n<>1 then raise exception 'The item was not turned on again'; end if;
end; $$;
reset role;
do $$
begin
  if (select count(*) from public.branch_hidden_items where item_id=current_setting('t.a')::uuid)<>1 then raise exception 'The other branch lost its choice'; end if;
  -- Removing a catalog item is not blocked by branch choices.
  set local role authenticated;
  perform pg_temp.act_as(current_setting('t.admin')::uuid);
  delete from public.catalog_items where id=current_setting('t.b')::uuid;
  reset role;
  if exists(select 1 from public.branch_hidden_items where item_id=current_setting('t.b')::uuid) then raise exception 'A removed item kept its choices'; end if;
  if has_table_privilege('anon','public.branch_hidden_items','select') then raise exception 'Signed-out visitors can read the list'; end if;
end; $$;
select 'branch_hidden_items passed' as result;
rollback;
