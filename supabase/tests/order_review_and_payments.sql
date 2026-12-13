-- Rollback-only checks for 202612130001_order_review_and_payments.sql. Uses Ahaa's own accounts with temporary
-- rows; explicit negative order numbers and ids avoid advancing the order-number sequence where possible.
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
  select id into strict business from public.businesses where slug='ahaa';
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
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Review A (rolled back)',category,unit,10,4,true,false) returning id into a;
  insert into public.catalog_items(name,category,unit_type,default_price,available_stock,is_active,is_taxable) values('Review B (rolled back)',category,unit,2,50,true,true) returning id into b;
  perform set_config('t.business',business::text,true); perform set_config('t.admin',admin::text,true); perform set_config('t.manager',manager::text,true);
  perform set_config('t.branch',branch::text,true); perform set_config('t.other',other::text,true); perform set_config('t.a',a::text,true); perform set_config('t.b',b::text,true);
end; $$;

set local role authenticated;

-- Ordering above stock: flagged, reviewed, stock corrected, then prepared as usual.
do $$
declare admin uuid:=current_setting('t.admin'); manager uuid:=current_setting('t.manager'); a uuid:=current_setting('t.a'); b uuid:=current_setting('t.b');
  big uuid:=gen_random_uuid(); normal uuid:=gen_random_uuid(); stamp timestamptz; la uuid; lb uuid; o public.orders%rowtype;
begin
  perform pg_temp.act_as(manager);
  perform public.create_branch_order(normal,jsonb_build_array(jsonb_build_object('item_id',a,'quantity',4)));
  if (select stock_review_status from public.orders where id=normal) is not null then raise exception 'An order within stock was sent for review'; end if;
  perform public.create_branch_order(big,jsonb_build_array(jsonb_build_object('item_id',a,'quantity',10),jsonb_build_object('item_id',b,'quantity',5)));
  select * into o from public.orders where id=big;
  if o.stock_review_status is distinct from 'PENDING' or o.status::text<>'SUBMITTED' or o.subtotal<>110 then raise exception 'An order above stock was not sent for review'; end if;
  perform pg_temp.refused(format('select public.create_branch_order(%L,%L)',gen_random_uuid(),jsonb_build_array(jsonb_build_object('item_id',a,'quantity',100001))),'Order at most%');
  perform pg_temp.refused(format('update public.orders set stock_review_status=null where id=%L',big),'Order reviews are managed%');
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,'[]','',o.updated_at),'Only an active admin%');

  perform pg_temp.act_as(admin);
  perform pg_temp.refused(format('update public.orders set status=%L where id=%L','PREPARING',big),'%above central stock%');
  select id into la from public.order_lines where order_id=big and item_id=a;
  select id into lb from public.order_lines where order_id=big and item_id=b;
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',11),jsonb_build_object('line_id',lb,'quantity',5)),'',o.updated_at),'%cannot exceed the order%');
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',0),jsonb_build_object('line_id',lb,'quantity',0)),'',o.updated_at),'Approve at least one%');
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',8)),'',o.updated_at),'Provide each order line once%');
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',8),jsonb_build_object('line_id',lb,'quantity',5)),'',o.updated_at-interval '1 second'),'This order changed%');
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',8,'stock',9),jsonb_build_object('line_id',lb,'quantity',5,'stock',50)),'',o.updated_at),'Central stock changed%');
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',8),jsonb_build_object('line_id',lb,'quantity',5)),'',o.updated_at),'Central stock changed%');
  perform public.review_order_stock(big,jsonb_build_array(jsonb_build_object('line_id',la,'quantity',8,'stock',4),jsonb_build_object('line_id',lb,'quantity',5,'stock',50)),'Only 8 ready',o.updated_at);
  select * into o from public.orders where id=big;
  if o.stock_review_status<>'APPROVED' or o.stock_review_note<>'Only 8 ready' or o.stock_reviewed_by<>admin then raise exception 'Review was not recorded'; end if;
  if (select available_stock from public.catalog_items where id=a)<>8 or (select available_stock from public.catalog_items where id=b)<>50 then raise exception 'Review corrected the wrong stock'; end if;
  if (select (fulfilled_quantity,stock_correction) from public.order_lines where id=la) is distinct from (8,4) then raise exception 'Reviewed quantities were not saved'; end if;
  if o.final_subtotal<>90 then raise exception 'Reviewed totals are wrong: %',o.final_subtotal; end if;
  update public.orders set status='PREPARING' where id=big;
  update public.orders set status='READY' where id=big;
  if (select available_stock from public.catalog_items where id=a)<>0 or (select available_stock from public.catalog_items where id=b)<>45 then raise exception 'Ready did not deduct the reviewed quantities'; end if;

  -- The other order's stock is gone by now: Ready refuses, and a review while Preparing settles it.
  update public.orders set status='PREPARING' where id=normal;
  perform pg_temp.refused(format('update public.orders set status=%L where id=%L','READY',normal),'Insufficient stock%');
  select updated_at into stamp from public.orders where id=normal;
  perform public.review_order_stock(normal,(select jsonb_agg(jsonb_build_object('line_id',id,'quantity',quantity,'stock',0)) from public.order_lines where order_id=normal),'',stamp);
  update public.orders set status='READY' where id=normal;
  if (select available_stock from public.catalog_items where id=a)<>0 then raise exception 'Late review left the wrong stock'; end if;
  perform pg_temp.refused(format('select public.review_order_stock(%L,%L,%L,%L)',normal,'[]','',now()),'Only Submitted or Preparing%');
  perform set_config('t.big',big::text,true); perform set_config('t.normal',normal::text,true);
end; $$;

-- Editing a submitted order asks for a new review, or clears it when it fits again.
do $$
declare manager uuid:=current_setting('t.manager'); b uuid:=current_setting('t.b'); o uuid:=gen_random_uuid(); stamp timestamptz;
begin
  perform pg_temp.act_as(manager);
  perform public.create_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',1)));
  select updated_at into stamp from public.orders where id=o;
  perform public.edit_submitted_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',60)),stamp);
  if (select stock_review_status from public.orders where id=o) is distinct from 'PENDING' then raise exception 'Edit above stock was not sent for review'; end if;
  select updated_at into stamp from public.orders where id=o;
  perform public.edit_submitted_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',2)),stamp);
  if (select stock_review_status from public.orders where id=o) is not null then raise exception 'Edit within stock still needs review'; end if;
  -- Submitted: removed at once, with a record.
  if public.request_order_delete(o,'Ordered twice')<>'DELETED' then raise exception 'Submitted order was not removed at once'; end if;
  if exists(select 1 from public.orders where id=o) or exists(select 1 from public.order_lines where order_id=o) then raise exception 'Submitted order was not removed'; end if;
  if exists(select 1 from public.order_deletions) then raise exception 'A branch can read deletion records'; end if;
  perform pg_temp.act_as(current_setting('t.admin')::uuid);
  if not exists(select 1 from public.order_deletions where order_id=o and reason='Ordered twice' and requested_by=manager and approved_by is null and jsonb_array_length(details->'lines')=1) then raise exception 'Deletion was not recorded'; end if;
end; $$;

-- The kitchen can reject an order it cannot supply.
do $$
declare b uuid:=current_setting('t.b'); o uuid:=gen_random_uuid(); before integer; after integer;
begin
  perform pg_temp.act_as(current_setting('t.manager')::uuid);
  perform public.create_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',500)));
  perform pg_temp.act_as(current_setting('t.admin')::uuid);
  select available_stock into before from public.catalog_items where id=b;
  update public.orders set status='CANCELLED' where id=o;
  select available_stock into after from public.catalog_items where id=b;
  if (select status::text from public.orders where id=o)<>'CANCELLED' or (select stock_review_status from public.orders where id=o) is not null or after<>before then raise exception 'Rejecting an order did not settle its review'; end if;
end; $$;

-- Delete requests for prepared orders.
do $$
declare admin uuid:=current_setting('t.admin'); manager uuid:=current_setting('t.manager'); a uuid:=current_setting('t.a'); b uuid:=current_setting('t.b');
  big uuid:=current_setting('t.big'); normal uuid:=current_setting('t.normal'); prep uuid:=gen_random_uuid(); foreign_order uuid; lines jsonb;
begin
  perform pg_temp.act_as(manager);
  perform pg_temp.refused(format('delete from public.orders where id=%L',big),'Use Delete Order%');
  if public.request_order_delete(big,'Not needed')<>'PENDING' then raise exception 'A Ready order was removed without the kitchen'; end if;
  perform pg_temp.refused(format('select public.request_order_delete(%L)',big),'%already has your request%');
  select jsonb_agg(jsonb_build_object('line_id',id,'quantity',fulfilled_quantity)) into lines from public.order_lines where order_id=big;
  perform pg_temp.refused(format('select public.submit_pickup_with_date(%L,%L,%L,false,current_date)',big,lines,''),'Answer the request%');
  perform pg_temp.refused(format('select public.review_order_delete(%L,true)',big),'Only an active admin%');
  perform public.withdraw_order_delete(big);
  if (select delete_request_status from public.orders where id=big) is not null then raise exception 'Request was not withdrawn'; end if;
  perform pg_temp.refused(format('select public.withdraw_order_delete(%L)',big),'%already answered%');
  perform public.request_order_delete(big,'Not needed');

  perform pg_temp.act_as(admin);
  if public.review_order_delete(big,false,'Already packed')<>'REJECTED' then raise exception 'Rejection was not returned'; end if;
  if (select status::text||delete_review_note from public.orders where id=big)<>'READYAlready packed' then raise exception 'Rejection was not recorded'; end if;
  perform pg_temp.refused(format('select public.review_order_delete(%L,true)',big),'%no longer open%');
  perform pg_temp.act_as(manager);
  perform public.request_order_delete(big,'Please');
  perform pg_temp.act_as(admin);
  if public.review_order_delete(big,true)<>'DELETED' then raise exception 'Approval was not returned'; end if;
  if exists(select 1 from public.orders where id=big) then raise exception 'Approved deletion did not remove the order'; end if;
  if (select available_stock from public.catalog_items where id=a)<>8 or (select available_stock from public.catalog_items where id=b)<>50 then raise exception 'Deleting a Ready order did not return its stock'; end if;
  if not exists(select 1 from public.order_deletions where order_id=big and approved_by=admin and requested_by=manager and status='READY') then raise exception 'Approved deletion was not recorded'; end if;

  -- Preparing: nothing was deducted, so nothing comes back. Cancelling instead settles the request.
  perform pg_temp.act_as(manager);
  perform public.create_branch_order(prep,jsonb_build_array(jsonb_build_object('item_id',b,'quantity',5)));
  perform pg_temp.act_as(admin);
  update public.orders set status='PREPARING' where id=prep;
  perform pg_temp.act_as(manager);
  perform public.request_order_delete(prep);
  perform pg_temp.act_as(admin);
  perform pg_temp.refused(format('update public.orders set status=%L where id=%L','READY',prep),'Answer the request%');
  update public.orders set status='CANCELLED' where id=prep;
  if (select delete_request_status from public.orders where id=prep) is not null then raise exception 'Cancelling left an open request'; end if;
  perform pg_temp.act_as(manager);
  if public.request_order_delete(prep)<>'DELETED' then raise exception 'A cancelled order could not be removed'; end if;
  if (select available_stock from public.catalog_items where id=b)<>50 then raise exception 'Stock changed for an order that was never Ready'; end if;

  -- Completed orders stay; a rejected pickup change does not block removal of a Ready order.
  select jsonb_agg(jsonb_build_object('line_id',id,'quantity',fulfilled_quantity)) into lines from public.order_lines where order_id=normal;
  perform public.submit_pickup_with_date(normal,lines,'',false,current_date);
  perform pg_temp.refused(format('select public.request_order_delete(%L)',normal),'Completed%');
  perform pg_temp.act_as(admin);
  insert into public.orders(location_id,order_number) values(current_setting('t.other')::uuid,-2147483111) returning id into foreign_order;
  perform pg_temp.act_as(manager);
  perform pg_temp.refused(format('select public.request_order_delete(%L)',foreign_order),'Order not found%');
end; $$;

-- Extra pickup above the recorded stock can be approved, collected or not; the record stops at zero.
do $$
declare admin uuid:=current_setting('t.admin'); manager uuid:=current_setting('t.manager'); a uuid:=current_setting('t.a'); o uuid; line uuid; request uuid; collected boolean;
begin
  foreach collected in array array[false,true] loop
    perform pg_temp.act_as(admin);
    update public.catalog_items set available_stock=3 where id=a;
    perform pg_temp.act_as(manager);
    o:=gen_random_uuid();
    perform public.create_branch_order(o,jsonb_build_array(jsonb_build_object('item_id',a,'quantity',1)));
    perform pg_temp.act_as(admin);
    update public.orders set status='PREPARING' where id=o; update public.orders set status='READY' where id=o;
    select id into line from public.order_lines where order_id=o;
    perform pg_temp.act_as(manager);
    if public.submit_pickup_with_date(o,jsonb_build_array(jsonb_build_object('line_id',line,'quantity',6)),'More needed',collected,current_date)<>'PENDING' then raise exception 'Extra pickup skipped approval'; end if;
    perform pg_temp.refused(format('select public.request_order_delete(%L)',o),'Finish the open pickup%');
    perform pg_temp.act_as(admin);
    select id into request from public.pickup_requests where order_id=o;
    perform public.review_pickup(request,true);
    if (select available_stock from public.catalog_items where id=a)<>0 then raise exception 'Approved extra pickup left the wrong stock (collected %)',collected; end if;
    if (select status::text from public.orders where id=o)<>'COMPLETED' or (select fulfilled_quantity from public.order_lines where id=line)<>6 then raise exception 'Approved extra pickup was not completed'; end if;
  end loop;
end; $$;

-- Catering payments.
do $$
declare manager uuid:=current_setting('t.manager'); branch uuid:=current_setting('t.branch'); past uuid; today uuid; old uuid;
begin
  perform pg_temp.act_as(manager);
  insert into public.catering_events(location_id,customer_name,customer_phone,guest_count,event_datetime,total_amount,advance_paid,balance_due,status)
  values(branch,'Past (rolled back)','4165550100',10,now()-interval '3 days',100,40,0,'CONFIRMED') returning id into past;
  if (select (status::text,balance_due) from public.catering_events where id=past) is distinct from ('CONFIRMED'::text,60.00::numeric) then raise exception 'An unpaid past event was completed, or its balance was trusted from the browser'; end if;
  perform public.complete_past_catering_events(branch);
  if (select status::text from public.catering_events where id=past)<>'CONFIRMED' then raise exception 'The daily check completed an unpaid event'; end if;
  perform pg_temp.refused(format('update public.catering_events set status=%L where id=%L','COMPLETED',past),'CA$60.00 is still due%');
  update public.catering_events set advance_paid=100 where id=past;
  if (select (status::text,balance_due) from public.catering_events where id=past) is distinct from ('COMPLETED'::text,0.00::numeric) then raise exception 'A paid past event was not completed'; end if;
  perform pg_temp.refused(format('update public.catering_events set total_amount=150 where id=%L',past),'CA$50.00 is still due%');
  perform pg_temp.refused(format('insert into public.catering_events(location_id,customer_name,customer_phone,guest_count,event_datetime,total_amount,advance_paid,balance_due,status) values(%L,%L,%L,1,now(),10,0,0,%L)',branch,'x','4165550100','COMPLETED'),'CA$10.00 is still due%');
  insert into public.catering_events(location_id,customer_name,customer_phone,guest_count,event_datetime,total_amount,advance_paid,balance_due,status)
  values(branch,'Today (rolled back)','4165550100',10,now(),100,100,0,'CONFIRMED') returning id into today;
  update public.catering_events set status='COMPLETED' where id=today;
  perform set_config('t.old',today::text,true);
end; $$;
reset role;
-- An event Completed with a balance before the rule: still editable, and it stays Completed.
alter table public.catering_events disable trigger normalize_catering_status;
update public.catering_events set advance_paid=20,balance_due=80 where id=current_setting('t.old')::uuid;
alter table public.catering_events enable trigger normalize_catering_status;
set local role authenticated;
do $$ begin
  update public.catering_events set notes='Called again' where id=current_setting('t.old')::uuid;
  update public.catering_events set advance_paid=50 where id=current_setting('t.old')::uuid;
  if (select (status::text,balance_due) from public.catering_events where id=current_setting('t.old')::uuid) is distinct from ('COMPLETED'::text,50.00::numeric) then raise exception 'An earlier completed event changed'; end if;
end; $$;
reset role;

-- Sign-in email changes (server only).
do $$
declare business uuid:=current_setting('t.business'); admin uuid:=current_setting('t.admin'); manager uuid:=current_setting('t.manager'); taken text;
begin
  if has_function_privilege('authenticated','public.set_business_user_email(uuid,uuid,uuid,text)','execute') or has_function_privilege('anon','public.set_business_user_email(uuid,uuid,uuid,text)','execute')
    or has_function_privilege('authenticated','public.remove_order_record(uuid,uuid,uuid,text)','execute') or has_function_privilege('anon','public.request_order_delete(uuid,text)','execute') then raise exception 'A protected function is callable from the browser'; end if;
  select email into taken from public.profiles where id=admin;
  perform pg_temp.refused(format('select public.set_business_user_email(%L,%L,%L,%L)',business,manager,manager,'new@example.com'),'An active business admin%');
  perform pg_temp.refused(format('select public.set_business_user_email(%L,%L,%L,%L)',business,admin,manager,'not an email'),'Enter a valid%');
  perform pg_temp.refused(format('select public.set_business_user_email(%L,%L,%L,%L)',business,admin,manager,upper(taken)),'%already used%');
  perform pg_temp.refused(format('select public.set_business_user_email(%L,%L,%L,%L)',business,admin,gen_random_uuid(),'new@example.com'),'Member not found');
  perform public.set_business_user_email(business,admin,manager,' Branch.Review@Example.com ');
  if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=manager and u.email='branch.review@example.com' and p.email=u.email) then raise exception 'Email was not changed everywhere'; end if;
  if exists(select 1 from auth.identities where user_id=manager and provider='email' and identity_data->>'email'<>'branch.review@example.com') then raise exception 'Sign-in identity kept the old email'; end if;
  perform public.set_business_user_email(business,admin,admin,'admin.review@example.com');
end; $$;
rollback;
select 'Order review, delete, catering payment and email checks passed; all changes rolled back' as result;
