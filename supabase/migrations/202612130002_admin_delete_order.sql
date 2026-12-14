-- Admins delete a branch order directly, without waiting for the branch to ask.
--
-- Same limits as the branch: not Completed, not invoiced, and no open pickup review, return or delete request.
-- A Ready order returns its items to central stock. A Cancelled one does not: its stock was settled when it was
-- cancelled. The removal is kept in order_deletions with the admin as both requester and approver.
-- Apply before deploying the app that uses it; nothing existing changes.
begin;
grant create on schema public to ahaa_operations;

create function public.delete_order_as_admin(p_order_id uuid, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare target public.orders%rowtype; line record; actor uuid := app_private.request_user_id();
begin
  if public."current_role"() is distinct from 'CENTRAL_ADMIN' then raise exception 'Only an active admin can delete this order.'; end if;
  if length(coalesce(p_reason,''))>1000 then raise exception 'Use a reason of at most 1,000 characters.'; end if;
  select * into target from public.orders where id=p_order_id for update;
  if not found then raise exception 'Order not found. It may already have been deleted.'; end if;
  if target.status::text='COMPLETED' or target.weekly_invoice_id is not null then raise exception 'Completed or invoiced orders cannot be deleted.'; end if;
  if target.delete_request_status='PENDING' then raise exception 'The branch asked to delete this order. Answer the request instead.'; end if;
  if target.pickup_approval_status='PENDING' or exists(select 1 from public.pickup_requests where order_id=target.id and return_status='PENDING') then raise exception 'Finish the open pickup review or return first.'; end if;
  if target.status::text='READY' and target.stock_deducted_at is not null then
    for line in select item_id,sum(fulfilled_quantity)::integer quantity from public.order_lines where order_id=target.id group by item_id order by item_id loop
      update public.catalog_items set available_stock=coalesce(available_stock,0)+line.quantity,updated_at=clock_timestamp() where id=line.item_id;
    end loop;
  end if;
  perform public.remove_order_record(target.id,actor,actor,p_reason);
end; $$;
revoke all on function public.delete_order_as_admin(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.delete_order_as_admin(uuid,text) to authenticated;
-- Owned like the other order functions, so row-level security applies inside it.
alter function public.delete_order_as_admin(uuid,text) owner to ahaa_operations;

revoke create on schema public from ahaa_operations;
notify pgrst, 'reload schema';
commit;
