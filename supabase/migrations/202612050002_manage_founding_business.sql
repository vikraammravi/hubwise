-- Ahaa (the founding business) is no longer protected from suspend, restore and delete: the platform
-- administrator manages it like any other business. Delete still needs the business suspended first and
-- its name typed back in the console; restoring still needs an active business admin.
-- "Cancel setup" (platform_delete_business) is unchanged: it applies only to a business still in setup.
-- Its address "aaha" stays reserved, so no other business can take it after a delete.
-- Release order: apply before deploying app code that offers these actions for Ahaa.
begin;

create or replace function public.platform_set_business_access(p_business_id uuid, p_suspended boolean) returns void
language plpgsql security definer set search_path='' as $$
declare business public.businesses%rowtype;
begin
  if not public.platform_is_administrator() then
    raise exception 'Platform access is required' using errcode='42501';
  end if;
  select * into business from public.businesses where id=p_business_id for update;
  if not found then raise exception 'Business not found' using errcode='P0002'; end if;
  if p_suspended is null or not business.isolation_ready
     or business.status <> (case when p_suspended then 'active' else 'suspended' end) then
    raise exception 'The requested access change is unavailable' using errcode='55000';
  end if;
  if not p_suspended and not exists (
    select 1 from public.business_memberships m join public.profiles p on p.id=m.user_id
    where m.business_id=p_business_id and m.role::text='CENTRAL_ADMIN'
      and m.status::text='active' and p.status::text='active'
  ) then
    raise exception 'An active business admin is required to restore access' using errcode='55000';
  end if;
  update public.businesses set status=case when p_suspended then 'suspended' else 'active' end,
    updated_at=clock_timestamp() where id=p_business_id;
end; $$;

create or replace function public.platform_delete_suspended_business(p_business_id uuid) returns text[]
language plpgsql security definer set search_path='' as $$
declare
  business public.businesses%rowtype;
  receipts text[];
begin
  if not public.platform_is_administrator() then
    raise exception 'Platform access is required' using errcode='42501';
  end if;
  select * into business from public.businesses where id=p_business_id for update;
  if not found then raise exception 'Business not found' using errcode='P0002'; end if;
  if business.status<>'suspended' then
    raise exception 'Suspend the business before deleting it' using errcode='55000';
  end if;
  if exists(select 1 from public.platform_owner_invitations where business_id=p_business_id and state='processing') then
    raise exception 'An admin is finishing their invitation; resolve it first' using errcode='55000';
  end if;

  select coalesce(array_agg(file_path) filter (where file_path is not null), '{}') into receipts
    from public.purchase_receipts where business_id=p_business_id;

  begin
    delete from public.pickup_request_lines where business_id=p_business_id;
    delete from public.pickup_requests where business_id=p_business_id;
    delete from public.invoice_edits where business_id=p_business_id;
    delete from public.branch_inventory_lines where business_id=p_business_id;
    delete from public.branch_inventory_counts where business_id=p_business_id;
    delete from public.receipt_scan_outcomes where business_id=p_business_id;
    delete from public.purchase_receipts where business_id=p_business_id;
    delete from public.order_lines where business_id=p_business_id;
    delete from public.orders where business_id=p_business_id;
    delete from public.weekly_invoice_publications where business_id=p_business_id;
    delete from public.weekly_invoices where business_id=p_business_id;
    delete from public.catering_events where business_id=p_business_id;
    delete from public.catalog_items where business_id=p_business_id;
    update public.catalog_categories set ever_used=false where business_id=p_business_id and ever_used;
    update public.catalog_units set ever_used=false where business_id=p_business_id and ever_used;
    delete from public.catalog_categories where business_id=p_business_id;
    delete from public.catalog_units where business_id=p_business_id;
    delete from public.platform_owner_invitations where business_id=p_business_id;
    delete from public.business_memberships where business_id=p_business_id;
    delete from public.locations where business_id=p_business_id;
    delete from public.businesses where id=p_business_id;
  exception when foreign_key_violation then
    -- A table added later that still holds this business's rows: nothing is removed.
    raise exception 'This business has records the delete does not cover yet' using errcode='55000';
  end;
  return receipts;
end; $$;

notify pgrst,'reload schema';
commit;
