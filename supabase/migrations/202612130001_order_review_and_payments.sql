-- Ordering above stock, delete requests, catering payments and member email changes.
--
-- 1. Branches may order more than the recorded central stock. The order is marked for a stock review, and the
--    kitchen approves, reduces or rejects the extra before preparing. Approving more than the record corrects it.
-- 2. Approving extra pickup no longer fails when the record is too low: the approval is the confirmation.
-- 3. Branches delete Submitted and Cancelled orders at once, and ask the kitchen to delete Preparing and Ready
--    ones. Approval returns deducted stock. Every removal is kept in order_deletions.
-- 4. A catering event with a balance cannot become Completed, by hand or automatically. Events already
--    Completed with a balance stay as they are.
-- 5. set_business_user_email: a business admin changes the sign-in email of their own account or a branch user.
-- Apply before deploying the app that uses it; every existing function keeps its signature.
begin;
grant create on schema public to ahaa_operations;

alter table public.orders
  add column stock_review_status text check (stock_review_status in ('PENDING','APPROVED')),
  add column stock_review_note text,
  add column stock_reviewed_by uuid references public.profiles(id) on delete set null,
  add column stock_reviewed_at timestamptz,
  add column delete_request_status text check (delete_request_status in ('PENDING','REJECTED')),
  add column delete_request_reason text,
  add column delete_requested_by uuid references public.profiles(id) on delete set null,
  add column delete_requested_at timestamptz,
  add column delete_review_note text;
-- Units a stock review added to central stock for this line.
alter table public.order_lines add column stock_correction integer not null default 0 check (stock_correction >= 0);

create table public.order_deletions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null default public.current_business_id() references public.businesses(id) on delete cascade,
  order_id uuid not null,
  order_number integer not null,
  location_id uuid not null,
  status text not null,
  reason text,
  requested_by uuid references public.profiles(id) on delete set null,
  approved_by uuid references public.profiles(id) on delete set null,
  -- The order, its lines, pickup requests and invoice edits as they were.
  details jsonb not null,
  deleted_at timestamptz not null default now()
);
create index order_deletions_business on public.order_deletions(business_id, deleted_at desc);
alter table public.order_deletions enable row level security;
revoke all on public.order_deletions from public, anon, authenticated;
grant select on public.order_deletions to authenticated;
grant select, insert on public.order_deletions to ahaa_operations;
create policy business_boundary on public.order_deletions as restrictive for all to ahaa_operations, authenticated
  using (business_id = (select public.current_business_id())) with check (business_id = (select public.current_business_id()));
create policy operations_internal on public.order_deletions for all to ahaa_operations using (true) with check (true);
create policy order_deletions_admin_read on public.order_deletions for select to authenticated
  using (public."current_role"() = 'CENTRAL_ADMIN');

-- Review fields change only through the functions below, and an open review stops the order moving on.
create function public.guard_order_reviews() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'INSERT' then
      if new.stock_review_status is not null or new.stock_review_note is not null or new.stock_reviewed_by is not null or new.stock_reviewed_at is not null
        or new.delete_request_status is not null or new.delete_request_reason is not null or new.delete_requested_by is not null
        or new.delete_requested_at is not null or new.delete_review_note is not null then
        raise exception 'Order reviews are managed by the review workflow.';
      end if;
      return new;
    end if;
    if (new.stock_review_status, new.stock_review_note, new.stock_reviewed_by, new.stock_reviewed_at, new.delete_request_status,
        new.delete_request_reason, new.delete_requested_by, new.delete_requested_at, new.delete_review_note)
      is distinct from (old.stock_review_status, old.stock_review_note, old.stock_reviewed_by, old.stock_reviewed_at, old.delete_request_status,
        old.delete_request_reason, old.delete_requested_by, old.delete_requested_at, old.delete_review_note) then
      raise exception 'Order reviews are managed by the review workflow.';
    end if;
  end if;
  if tg_op = 'INSERT' then return new; end if;

  -- Cancelling settles both reviews.
  if new.status::text = 'CANCELLED' and old.status::text is distinct from 'CANCELLED' then
    if new.stock_review_status = 'PENDING' then new.stock_review_status := null; end if;
    if new.delete_request_status = 'PENDING' then new.delete_request_status := null; end if;
    return new;
  end if;
  if new.stock_review_status = 'PENDING' and new.status::text in ('PREPARING','READY') and new.status is distinct from old.status then
    raise exception 'This order is above central stock. Open it and review the quantities first.';
  end if;
  if new.delete_request_status = 'PENDING' and (new.status is distinct from old.status
    or new.pickup_approval_status is distinct from old.pickup_approval_status
    or new.weekly_invoice_id is distinct from old.weekly_invoice_id) then
    raise exception 'Answer the request to delete this order first.';
  end if;
  return new;
end; $$;
revoke all on function public.guard_order_reviews() from public, anon, authenticated;
create trigger orders_guard_reviews before insert or update on public.orders for each row execute function public.guard_order_reviews();

-- Orders are removed only by the functions below, which keep a record.
create or replace function public.guard_settled_order_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated','anon') then raise exception 'Use Delete Order to remove an order.'; end if;
  return old;
end; $$;

create or replace function public.create_branch_order(p_order_id uuid, p_quantities jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor public.profiles%rowtype; previous public.orders%rowtype; product public.catalog_items%rowtype; entry jsonb; qty numeric;
  subtotal numeric:=0; tax numeric:=0; over_stock boolean:=false; expected jsonb; actual jsonb;
begin
  select * into actor from app_private.workspace_profiles where id=app_private.request_user_id();
  if actor.id is null or actor.status::text is distinct from 'active' or actor.role::text is distinct from 'BRANCH_MANAGER' or actor.location_id is null then raise exception 'Only an active branch manager can place an order.'; end if;
  if p_order_id is null or jsonb_typeof(p_quantities) is distinct from 'array' or jsonb_array_length(p_quantities)=0 then raise exception 'Select at least one item.'; end if;
  if (select count(distinct value->>'item_id') from jsonb_array_elements(p_quantities))<>jsonb_array_length(p_quantities) then raise exception 'Select each item once.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text,0));
  select * into previous from public.orders where id=p_order_id;
  if found then
    if previous.created_by is distinct from actor.id or previous.location_id is distinct from actor.location_id then raise exception 'This order identifier is unavailable.'; end if;
    select jsonb_agg(jsonb_build_object('item_id',value->>'item_id','quantity',(value->>'quantity')::numeric) order by value->>'item_id') into expected from jsonb_array_elements(p_quantities);
    select jsonb_agg(jsonb_build_object('item_id',item_id::text,'quantity',quantity) order by item_id::text) into actual from public.order_lines where order_id=p_order_id;
    if actual is distinct from expected then raise exception 'This order was already submitted. Open Orders before making further changes.'; end if;
    return p_order_id;
  end if;
  perform 1 from public.catalog_items where id in (select (value->>'item_id')::uuid from jsonb_array_elements(p_quantities)) order by id for share;
  for entry in select value from jsonb_array_elements(p_quantities) loop
    if jsonb_typeof(entry->'quantity') is distinct from 'number' then raise exception 'Enter positive whole-unit quantities.'; end if;
    qty:=(entry->>'quantity')::numeric;
    if qty<1 or qty<>trunc(qty) then raise exception 'Enter positive whole-unit quantities.'; end if;
    if qty>100000 then raise exception 'Order at most 100,000 units of an item.'; end if;
    select * into product from public.catalog_items where id=(entry->>'item_id')::uuid;
    if not found or product.is_active is not true then raise exception 'An item is unavailable. Review the latest catalog.'; end if;
    over_stock:=over_stock or qty>coalesce(product.available_stock,0);
    subtotal:=subtotal+qty*product.default_price;
    if product.is_taxable then tax:=tax+qty*product.default_price*0.13; end if;
  end loop;
  insert into public.orders(id,location_id,status,created_by,subtotal,tax_amount,total_amount,stock_review_status)
  values(p_order_id,actor.location_id,'SUBMITTED',actor.id,round(subtotal,2),round(tax,2),round(subtotal,2)+round(tax,2),case when over_stock then 'PENDING' end);
  for entry in select value from jsonb_array_elements(p_quantities) loop
    select * into product from public.catalog_items where id=(entry->>'item_id')::uuid;
    qty:=(entry->>'quantity')::numeric;
    insert into public.order_lines(order_id,item_id,quantity,fulfilled_quantity,unit_price,is_taxable,line_total)
    values(p_order_id,product.id,qty::integer,qty::integer,product.default_price,coalesce(product.is_taxable,false),qty*product.default_price);
  end loop;
  return p_order_id;
end; $$;

create or replace function public.edit_submitted_branch_order(p_order_id uuid, p_quantities jsonb, p_expected_updated_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.profiles%rowtype; target public.orders%rowtype; entry jsonb; product public.catalog_items%rowtype; existing public.order_lines%rowtype; qty numeric; price numeric; taxable boolean; sub numeric; tax numeric; over_stock boolean:=false;
begin
 select * into actor from app_private.workspace_profiles where id=app_private.request_user_id();
 if actor.id is null or actor.status::text is distinct from 'active' or actor.role::text is distinct from 'BRANCH_MANAGER' or actor.location_id is null then raise exception 'Only an active branch manager can edit a submitted order.';end if;
 select * into target from public.orders where id=p_order_id and location_id=actor.location_id for update;
 if not found then raise exception 'Order not found for your branch.';end if;
 if target.status::text is distinct from 'SUBMITTED' or target.weekly_invoice_id is not null or target.stock_deducted_at is not null or target.pickup_approval_status is not null then raise exception 'Only Submitted orders can be edited. Central kitchen may have started preparing this order.';end if;
 if target.updated_at is distinct from p_expected_updated_at then raise exception 'This order changed. Reload it before making changes.';end if;
 if jsonb_typeof(p_quantities) is distinct from 'array' or jsonb_array_length(p_quantities)=0 then raise exception 'Select at least one item.';end if;
 if (select count(distinct value->>'item_id') from jsonb_array_elements(p_quantities))<>jsonb_array_length(p_quantities) then raise exception 'Select each item once.';end if;
 perform 1 from public.catalog_items where id in (select (value->>'item_id')::uuid from jsonb_array_elements(p_quantities)) order by id for share;
 for entry in select value from jsonb_array_elements(p_quantities) loop
  if jsonb_typeof(entry->'quantity') is distinct from 'number' then raise exception 'Enter whole-unit quantities.';end if;
  qty:=(entry->>'quantity')::numeric;
  if qty<1 or qty<>trunc(qty) then raise exception 'Quantities must be positive whole units.';end if;
  if qty>100000 then raise exception 'Order at most 100,000 units of an item.';end if;
  select * into product from public.catalog_items where id=(entry->>'item_id')::uuid;
  if not found or product.is_active is not true then raise exception 'An item is unavailable. Review the latest catalog.';end if;
  over_stock:=over_stock or qty>coalesce(product.available_stock,0);
 end loop;
 delete from public.order_lines where order_id=p_order_id and item_id not in (select (value->>'item_id')::uuid from jsonb_array_elements(p_quantities));
 for entry in select value from jsonb_array_elements(p_quantities) loop
  qty:=(entry->>'quantity')::numeric;
  select * into existing from public.order_lines where order_id=p_order_id and item_id=(entry->>'item_id')::uuid;
  if found then
   update public.order_lines set quantity=qty::integer,fulfilled_quantity=qty::integer,line_total=qty*existing.unit_price,stock_correction=0 where id=existing.id;
  else
   select * into product from public.catalog_items where id=(entry->>'item_id')::uuid;
   price:=product.default_price;taxable:=coalesce(product.is_taxable,false);
   insert into public.order_lines(order_id,item_id,quantity,fulfilled_quantity,unit_price,is_taxable,line_total) values(p_order_id,product.id,qty::integer,qty::integer,price,taxable,qty*price);
  end if;
 end loop;
 select round(coalesce(sum(line_total),0),2),round(coalesce(sum(case when is_taxable then line_total*0.13 else 0 end),0),2) into sub,tax from public.order_lines where order_id=p_order_id;
 update public.orders set subtotal=sub,tax_amount=tax,total_amount=sub+tax,stock_review_status=case when over_stock then 'PENDING' end,stock_review_note=null,stock_reviewed_by=null,stock_reviewed_at=null,updated_at=clock_timestamp() where id=p_order_id;
 return p_order_id;
end; $function$;

-- The kitchen confirms what it can supply. Quantities above the record raise the record to match.
create function public.review_order_stock(p_order_id uuid, p_lines jsonb, p_note text, p_expected_updated_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare target public.orders%rowtype; line public.order_lines%rowtype; input jsonb; total integer; needed record; available integer;
begin
  if public."current_role"() is distinct from 'CENTRAL_ADMIN' then raise exception 'Only an active admin can review an order.'; end if;
  select * into target from public.orders where id=p_order_id for update;
  if not found or target.status::text not in ('SUBMITTED','PREPARING') then raise exception 'Only Submitted or Preparing orders can be reviewed. Refresh this order.'; end if;
  if target.delete_request_status='PENDING' then raise exception 'Answer the request to delete this order first.'; end if;
  if target.updated_at is distinct from p_expected_updated_at then raise exception 'This order changed. Reload it before reviewing.'; end if;
  if length(coalesce(p_note,''))>1000 then raise exception 'Use a note of at most 1,000 characters.'; end if;
  select count(*) into total from public.order_lines where order_id=target.id;
  if total=0 or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<>total
    or (select count(distinct value->>'line_id') from jsonb_array_elements(p_lines))<>total then raise exception 'Provide each order line once.'; end if;
  for line in select * from public.order_lines where order_id=target.id order by id for update loop
    select value into input from jsonb_array_elements(p_lines) where value->>'line_id'=line.id::text;
    if input is null or coalesce(input->>'quantity','') !~ '^[0-9]{1,9}$' then raise exception 'Use whole quantities.'; end if;
    if (input->>'quantity')::integer>line.quantity then raise exception 'Approved quantities cannot exceed the order.'; end if;
    update public.order_lines set fulfilled_quantity=(input->>'quantity')::integer,stock_correction=0 where id=line.id;
  end loop;
  if not exists(select 1 from public.order_lines where order_id=target.id and fulfilled_quantity>0) then raise exception 'Approve at least one item, or cancel the order.'; end if;
  for needed in select item_id,sum(fulfilled_quantity)::integer quantity,(array_agg(id order by id))[1] line_id from public.order_lines where order_id=target.id group by item_id order by item_id loop
    select coalesce(available_stock,0) into available from public.catalog_items where id=needed.item_id for update;
    if not found then raise exception 'A catalog item on this order no longer exists.'; end if;
    if needed.quantity>available then
      -- Raise the record only from the number the admin was shown, so a stale page cannot invent stock.
      if exists(select 1 from public.order_lines l join jsonb_array_elements(p_lines) v on v.value->>'line_id'=l.id::text
        where l.order_id=target.id and l.item_id=needed.item_id and v.value->>'stock' is distinct from available::text) then
        raise exception 'Central stock changed while you were reviewing. Check the new numbers and save again.';
      end if;
      update public.catalog_items set available_stock=needed.quantity,updated_at=clock_timestamp() where id=needed.item_id;
      update public.order_lines set stock_correction=needed.quantity-available where id=needed.line_id;
    end if;
  end loop;
  update public.orders set stock_review_status='APPROVED',stock_review_note=nullif(trim(p_note),''),stock_reviewed_by=app_private.request_user_id(),stock_reviewed_at=now(),updated_at=clock_timestamp() where id=target.id;
end; $$;

create or replace function public.review_pickup(p_request_id uuid, p_approve boolean, p_note text DEFAULT ''::text, p_returns jsonb DEFAULT '{}'::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=app_private.request_user_id(); target_id uuid; target public.orders%rowtype; request public.pickup_requests%rowtype; line record; available integer; delta integer; usable boolean; needs_return boolean;
begin
  if public."current_role"() is distinct from 'CENTRAL_ADMIN' then raise exception 'Only an active admin can review pickup.'; end if;
  select order_id into target_id from public.pickup_requests where id=p_request_id;
  if not found then raise exception 'Request not found.'; end if;
  select * into target from public.orders where id=target_id for update;
  select * into request from public.pickup_requests where id=p_request_id for update;
  if request.status<>'PENDING' or target.status::text is distinct from 'READY' or target.pickup_approval_status is distinct from 'PENDING' or p_approve is null then raise exception 'Request is no longer pending.'; end if;
  if not p_approve then
    needs_return:=request.already_collected and exists(select 1 from public.pickup_request_lines where request_id=request.id and pickup_quantity>prepared_quantity);
    update public.pickup_request_lines set return_quantity=greatest(pickup_quantity-prepared_quantity,0) where request_id=request.id and needs_return;
    update public.pickup_requests set status='REJECTED',reviewed_by=actor,reviewed_at=now(),review_note=nullif(trim(p_note),''),return_status=case when needs_return then 'PENDING' else null end where id=request.id;
    update public.orders set pickup_approval_status='REJECTED',updated_at=clock_timestamp() where id=target.id;
    return case when needs_return then 'RETURN_PENDING' else 'REJECTED' end;
  end if;
  for line in select r.*,l.fulfilled_quantity from public.pickup_request_lines r join public.order_lines l on l.id=r.order_line_id where r.request_id=request.id order by r.item_id,r.id for update of l loop
    if line.fulfilled_quantity<>line.prepared_quantity then raise exception 'Prepared quantities changed. Reload the request.'; end if;
    delta:=line.prepared_quantity-line.pickup_quantity; usable:=null;
    if delta>0 then
      if jsonb_typeof(p_returns->line.order_line_id::text) is distinct from 'boolean' then raise exception 'Choose what happens to every reduced quantity.'; end if;
      usable:=(p_returns->>line.order_line_id::text)::boolean;
      if not usable then delta:=0; end if;
    elsif request.already_collected then delta:=0;
    end if;
    select available_stock into available from public.catalog_items where id=line.item_id for update;
    if available is null then raise exception 'A catalog item on this order no longer exists.'; end if;
    -- Approving confirms the kitchen had the extras, even above its recorded stock: the record stops at zero.
    delta:=greatest(delta,-available);
    update public.catalog_items set available_stock=available_stock+delta,updated_at=clock_timestamp() where id=line.item_id;
    update public.pickup_request_lines set return_to_stock=usable,stock_adjustment=delta-extra_stock_debited where id=line.id;
    update public.order_lines set fulfilled_quantity=line.pickup_quantity where id=line.order_line_id;
  end loop;
  update public.pickup_requests set status='APPROVED',reviewed_by=actor,reviewed_at=now(),review_note=nullif(trim(p_note),'') where id=request.id;
  update public.orders set status='COMPLETED',pickup_approval_status='APPROVED',pickup_confirmed_by=actor,pickup_confirmed_at=now(),updated_at=clock_timestamp() where id=target.id;
  return 'APPROVED';
end; $function$;

-- Internal: removes an order the callers below have locked and checked, keeping a record of it.
create function public.remove_order_record(p_order_id uuid, p_requested_by uuid, p_approved_by uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare target public.orders%rowtype;
begin
  select * into strict target from public.orders where id=p_order_id for update;
  insert into public.order_deletions(business_id,order_id,order_number,location_id,status,reason,requested_by,approved_by,details)
  values(target.business_id,target.id,target.order_number,target.location_id,target.status::text,nullif(trim(p_reason),''),p_requested_by,p_approved_by,
    jsonb_build_object('order',to_jsonb(target),
      'lines',(select coalesce(jsonb_agg(to_jsonb(l)||jsonb_build_object('item_name',c.name)),'[]') from public.order_lines l left join public.catalog_items c on c.id=l.item_id where l.order_id=target.id),
      'pickup_requests',(select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('lines',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.pickup_request_lines p where p.request_id=r.id))),'[]') from public.pickup_requests r where r.order_id=target.id),
      'invoice_edits',(select coalesce(jsonb_agg(to_jsonb(e)),'[]') from public.invoice_edits e where e.order_id=target.id)));
  delete from public.invoice_edits where order_id=target.id;
  delete from public.pickup_request_lines where request_id in (select id from public.pickup_requests where order_id=target.id);
  delete from public.pickup_requests where order_id=target.id;
  delete from public.orders where id=target.id;
end; $$;

-- Returns DELETED, or PENDING when the kitchen has to answer.
create function public.request_order_delete(p_order_id uuid, p_reason text default '') returns text
language plpgsql security definer set search_path = '' as $$
declare actor public.profiles%rowtype; target public.orders%rowtype;
begin
  select * into actor from app_private.workspace_profiles where id=app_private.request_user_id();
  if actor.id is null or actor.status::text is distinct from 'active' or actor.role::text is distinct from 'BRANCH_MANAGER' or actor.location_id is null then raise exception 'Only an active branch manager can delete an order.'; end if;
  if length(coalesce(p_reason,''))>1000 then raise exception 'Use a reason of at most 1,000 characters.'; end if;
  select * into target from public.orders where id=p_order_id and location_id=actor.location_id for update;
  if not found then raise exception 'Order not found for your branch.'; end if;
  if target.status::text='COMPLETED' or target.weekly_invoice_id is not null then raise exception 'Completed or invoiced orders cannot be deleted.'; end if;
  if target.delete_request_status='PENDING' then raise exception 'The kitchen already has your request to delete this order.'; end if;
  if target.pickup_approval_status='PENDING' or exists(select 1 from public.pickup_requests where order_id=target.id and return_status='PENDING') then raise exception 'Finish the open pickup review or return first.'; end if;
  if target.status::text in ('SUBMITTED','CANCELLED') then
    perform public.remove_order_record(target.id,actor.id,null,p_reason);
    return 'DELETED';
  end if;
  update public.orders set delete_request_status='PENDING',delete_request_reason=nullif(trim(p_reason),''),delete_requested_by=actor.id,delete_requested_at=now(),delete_review_note=null,updated_at=clock_timestamp() where id=target.id;
  return 'PENDING';
end; $$;

create function public.withdraw_order_delete(p_order_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor public.profiles%rowtype;
begin
  select * into actor from app_private.workspace_profiles where id=app_private.request_user_id();
  if actor.id is null or actor.status::text is distinct from 'active' or actor.role::text is distinct from 'BRANCH_MANAGER' or actor.location_id is null then raise exception 'Only an active branch manager can withdraw this request.'; end if;
  update public.orders set delete_request_status=null,delete_request_reason=null,delete_requested_by=null,delete_requested_at=null,updated_at=clock_timestamp()
  where id=p_order_id and location_id=actor.location_id and delete_request_status='PENDING';
  if not found then raise exception 'This request was already answered. Refresh the order.'; end if;
end; $$;

create function public.review_order_delete(p_order_id uuid, p_approve boolean, p_note text default '') returns text
language plpgsql security definer set search_path = '' as $$
declare target public.orders%rowtype; line record;
begin
  if public."current_role"() is distinct from 'CENTRAL_ADMIN' then raise exception 'Only an active admin can answer a delete request.'; end if;
  if length(coalesce(p_note,''))>1000 then raise exception 'Use a note of at most 1,000 characters.'; end if;
  select * into target from public.orders where id=p_order_id for update;
  if not found or target.delete_request_status is distinct from 'PENDING' or target.status::text not in ('PREPARING','READY') or p_approve is null then raise exception 'This request is no longer open. Refresh the order.'; end if;
  if not p_approve then
    update public.orders set delete_request_status='REJECTED',delete_review_note=nullif(trim(p_note),''),updated_at=clock_timestamp() where id=target.id;
    return 'REJECTED';
  end if;
  if target.stock_deducted_at is not null then
    for line in select item_id,sum(fulfilled_quantity)::integer quantity from public.order_lines where order_id=target.id group by item_id order by item_id loop
      update public.catalog_items set available_stock=coalesce(available_stock,0)+line.quantity,updated_at=clock_timestamp() where id=line.item_id;
    end loop;
  end if;
  perform public.remove_order_record(target.id,target.delete_requested_by,app_private.request_user_id(),target.delete_request_reason);
  return 'DELETED';
end; $$;

-- Catering: the balance is always total less paid, and Completed needs it settled.
create or replace function public.normalize_catering_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.balance_due := greatest(new.total_amount - coalesce(new.advance_paid,0), 0);
  if new.status::text='CONFIRMED' and new.balance_due=0 and (new.event_datetime at time zone 'America/Toronto')::date<(now() at time zone 'America/Toronto')::date then
    new.status := 'COMPLETED';
  end if;
  -- Events already Completed with a balance before this rule can still be edited.
  if new.status::text='COMPLETED' and new.balance_due>0
    and not (tg_op='UPDATE' and old.status::text='COMPLETED' and old.total_amount-coalesce(old.advance_paid,0)>0) then
    raise exception 'CA$% is still due. Record the payment before completing this event.', to_char(new.balance_due,'FM999999990.00');
  end if;
  return new;
end; $$;
drop trigger normalize_catering_status on public.catering_events;
create trigger normalize_catering_status before insert or update on public.catering_events for each row execute function public.normalize_catering_status();

create or replace function public.complete_past_catering_events(p_location_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare actor public.profiles%rowtype; changed integer;
begin
  select * into actor from app_private.workspace_profiles where id=app_private.request_user_id();
  if actor.id is null or actor.status::text is distinct from 'active' then raise exception 'An active account is required.'; end if;
  if actor.role::text='CENTRAL_ADMIN' then
    if not exists(select 1 from public.locations where id=p_location_id and is_central) then raise exception 'Choose the central kitchen location.'; end if;
  elsif actor.role::text not in ('BRANCH_MANAGER','BRANCH_EMPLOYEE') or actor.location_id is distinct from p_location_id then raise exception 'This location is not available for your account.';
  end if;
  update public.catering_events set status='COMPLETED',updated_at=clock_timestamp()
  where location_id=p_location_id and status::text='CONFIRMED' and total_amount<=coalesce(advance_paid,0)
    and event_datetime<date_trunc('day',now() at time zone 'America/Toronto') at time zone 'America/Toronto';
  get diagnostics changed=row_count; return changed;
end; $$;

-- Server only. The sign-in account, its identity and the profile change together. Open reset links stop working,
-- because they were sent to the old address.
create function public.set_business_user_email(p_business_id uuid, p_actor_id uuid, p_user_id uuid, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare address text:=lower(trim(p_email)); target public.business_memberships%rowtype; current_email text;
begin
  perform 1 from public.businesses where id=p_business_id and status='active' for update;
  if not found or not exists(select 1 from public.business_memberships m join public.profiles p on p.id=m.user_id
    where m.business_id=p_business_id and m.user_id=p_actor_id and m.role::text='CENTRAL_ADMIN' and m.status::text='active' and p.status::text='active') then
    raise exception 'An active business admin is required';
  end if;
  if address is null or length(address)>254 or address !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'Enter a valid email address'; end if;
  select * into target from public.business_memberships where business_id=p_business_id and user_id=p_user_id for update;
  if not found then raise exception 'Member not found'; end if;
  if p_user_id<>p_actor_id then
    if target.role::text='CENTRAL_ADMIN' then raise exception 'Another admin must change their own email'; end if;
    if exists(select 1 from public.business_memberships where user_id=p_user_id and business_id<>p_business_id)
      or exists(select 1 from public.platform_administrators where user_id=p_user_id) then
      raise exception 'This account is also used outside this business. Its owner must change the email';
    end if;
  end if;
  select email into current_email from auth.users where id=p_user_id for update;
  if not found then raise exception 'Member not found'; end if;
  if lower(current_email)=address then return; end if;
  if exists(select 1 from auth.users where lower(email)=address and id<>p_user_id) or exists(select 1 from public.profiles where lower(email)=address and id<>p_user_id) then
    raise exception 'That email is already used by another account';
  end if;
  update auth.users set email=address,email_confirmed_at=coalesce(email_confirmed_at,now()),email_change='',email_change_token_new='',email_change_token_current='',
    email_change_confirm_status=0,recovery_token='',updated_at=now() where id=p_user_id;
  update auth.identities set identity_data=jsonb_set(identity_data,'{email}',to_jsonb(address)),updated_at=now() where user_id=p_user_id and provider='email';
  update public.profiles set email=address,updated_at=clock_timestamp() where id=p_user_id;
  if not found then raise exception 'Member not found'; end if;
  delete from public.password_reset_tokens where user_id=p_user_id and used_at is null;
  delete from auth.one_time_tokens where user_id=p_user_id;
  insert into public.platform_audit_log(actor_id,entity_type,entity_id,operation,previous_value,next_value)
  values(p_actor_id,'business_user_email',p_business_id::text||'/'||p_user_id::text,'UPDATE',jsonb_build_object('email',current_email),jsonb_build_object('email',address));
end; $$;
revoke all on function public.set_business_user_email(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.set_business_user_email(uuid,uuid,uuid,text) to service_role;

revoke all on function public.review_order_stock(uuid,jsonb,text,timestamptz), public.remove_order_record(uuid,uuid,uuid,text),
  public.request_order_delete(uuid,text), public.withdraw_order_delete(uuid), public.review_order_delete(uuid,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function public.review_order_stock(uuid,jsonb,text,timestamptz), public.request_order_delete(uuid,text),
  public.withdraw_order_delete(uuid), public.review_order_delete(uuid,boolean,text) to authenticated;
-- Owned like the other order functions, so row-level security applies inside them.
alter function public.review_order_stock(uuid,jsonb,text,timestamptz) owner to ahaa_operations;
alter function public.remove_order_record(uuid,uuid,uuid,text) owner to ahaa_operations;
alter function public.request_order_delete(uuid,text) owner to ahaa_operations;
alter function public.withdraw_order_delete(uuid) owner to ahaa_operations;
alter function public.review_order_delete(uuid,boolean,text) owner to ahaa_operations;

revoke create on schema public from ahaa_operations;
notify pgrst, 'reload schema';
commit;
