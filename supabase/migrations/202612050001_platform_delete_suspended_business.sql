-- Delete a suspended business with all of its data. "Cancel setup" (platform_delete_business) stays
-- for businesses still in setup; this is for a business that was activated and has been suspended.
--
-- Only a platform administrator, only a suspended business, never the founding business (Ahaa), and
-- not while an admin is finishing an invitation. Everything that belongs to the business is removed
-- in one transaction: orders and their lines, pickups, invoices and their publications and edits,
-- stock counts, catering, receipts and their scan outcomes, catalog, branches, memberships and
-- invitations; password reset tokens and its email sending domain go with it (on delete cascade),
-- and its email log keeps the counts without the business (on delete set null). Sign-in accounts are
-- kept; a member's profile loses its branch (on delete set null).
-- Returns the receipt file paths so the caller removes those files from Storage (with the logos and
-- the provider's sending domain) after this commits. The business_audit and membership_audit
-- triggers record the deletion and its actor.
-- The delete guards on orders and order lines apply to signed-in users only; this runs as the owner.
-- Catalog options that were used refuse deletion, so their flag is cleared first (they are deleted
-- with everything else in the same transaction).
-- Release order: apply before deploying app code that offers "Delete business".
begin;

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
  if business.slug in ('ahaa','aaha') then
    raise exception 'The founding business is protected' using errcode='42501';
  end if;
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

revoke all on function public.platform_delete_suspended_business(uuid) from public, anon;
grant execute on function public.platform_delete_suspended_business(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
