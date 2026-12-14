-- Less admin work per branch order.
--
-- 1. An order above central stock no longer waits for a review. stock_review_status='PENDING' is only a label until
--    the order is Ready; review_order_stock stays available for a kitchen that wants to send less.
-- 2. Submitted orders can go straight to Ready. Preparing is optional.
-- 3. Ready no longer fails when the stock record is too low. Marking an order Ready confirms the kitchen has the
--    items, so the record stops at zero, as it already does for approved pickup extras.
-- Apply before deploying the app that uses it. Function signatures, owners and permissions do not change.
begin;

create or replace function public.guard_order_reviews() returns trigger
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
  if new.delete_request_status = 'PENDING' and (new.status is distinct from old.status
    or new.pickup_approval_status is distinct from old.pickup_approval_status
    or new.weekly_invoice_id is distinct from old.weekly_invoice_id) then
    raise exception 'Answer the request to delete this order first.';
  end if;
  -- Ready answers "above stock": the kitchen has the items.
  if new.status::text = 'READY' and new.stock_review_status = 'PENDING' then new.stock_review_status := null; end if;
  return new;
end; $$;

create or replace function public.guard_order_status_transition() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and new.status is distinct from old.status
     and (old.status::text, new.status::text) not in (
       ('SUBMITTED', 'PREPARING'),
       ('SUBMITTED', 'READY'),
       ('PREPARING', 'READY'),
       ('SUBMITTED', 'CANCELLED'),
       ('PREPARING', 'CANCELLED'),
       -- Rejected later by orders_guard_pickup with its own message.
       ('READY', 'COMPLETED')
     ) then
    raise exception 'Order status cannot change from % to %.',
      initcap(old.status::text), initcap(new.status::text);
  end if;
  return new;
end; $$;

create or replace function public.deduct_stock_when_order_ready() returns trigger
language plpgsql set search_path = '' as $$
declare item record;
begin
  if tg_op = 'INSERT' then
    if new.status::text <> 'SUBMITTED' then raise exception 'New orders must be Submitted.'; end if;
    new.stock_deducted_at := null;
    return new;
  end if;
  new.stock_deducted_at := old.stock_deducted_at;
  if old.stock_deducted_at is not null then
    if new.status::text in ('SUBMITTED', 'PREPARING') then raise exception 'An order already prepared cannot return to an earlier status.'; end if;
    return new;
  end if;
  if new.status::text = 'COMPLETED' then raise exception 'Mark the order Ready before completing it.'; end if;
  if new.status::text = 'READY' and old.status::text is distinct from 'READY' then
    if not exists (select 1 from app_private.workspace_profiles where id = app_private.request_user_id() and role::text = 'CENTRAL_ADMIN' and status::text = 'active') then raise exception 'Only an active central admin can mark an order Ready.'; end if;
    if not exists (select 1 from public.order_lines where order_id = new.id) then raise exception 'Cannot mark an order without line items Ready.'; end if;
    if exists (select 1 from public.order_lines where order_id = new.id and (fulfilled_quantity is null or fulfilled_quantity < 0 or fulfilled_quantity > quantity)) then raise exception 'Save valid fulfillment quantities before marking this order Ready.'; end if;
    for item in select item_id, sum(fulfilled_quantity) as quantity from public.order_lines where order_id = new.id group by item_id order by item_id loop
      -- One statement, so two orders made Ready together cannot both use the same stock.
      update public.catalog_items set available_stock = greatest(coalesce(available_stock, 0) - item.quantity, 0), updated_at = now() where id = item.item_id;
      if not found then raise exception 'Unable to update stock for item %.', item.item_id; end if;
    end loop;
    new.stock_deducted_at := now();
  end if;
  return new;
end; $$;

notify pgrst, 'reload schema';
commit;
