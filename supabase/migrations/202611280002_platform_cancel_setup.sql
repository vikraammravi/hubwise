-- "Cancel setup": a business that is still in setup can be deleted even after an admin was invited
-- or assigned, or branding, invoice details or AI scan settings were saved. Previously only a
-- completely empty setup could be deleted, and an invited-but-not-activated business could be
-- neither deleted nor suspended.
--
-- Still refused: the founding business (Ahaa), any activated (isolation-ready) business (suspend
-- it instead), a setup whose invitation is being redeemed right now (resolve it first, so the new
-- admin's account is not stranded), and any business with records (orders, branches, catalog and
-- so on): in environments with the business-isolation install those tables reference businesses
-- without cascade, so the delete fails and nothing is removed.
-- Invitations and the pending admin's membership are removed with the business; the admin's
-- sign-in account itself is kept. Uploaded logos are removed from Storage by the caller after
-- this succeeds (Storage is not deleted from SQL); a leftover file under the id is harmless.
-- Release order: apply before deploying app code that offers "Cancel setup".
begin;

create or replace function public.platform_delete_business(p_business_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare business public.businesses%rowtype;
begin
  if not public.platform_is_administrator() then
    raise exception 'Platform access is required' using errcode='42501';
  end if;
  select * into business from public.businesses where id=p_business_id for update;
  if not found then raise exception 'Business not found' using errcode='P0002'; end if;
  if business.slug in ('ahaa','aaha') then
    raise exception 'The founding business is protected' using errcode='42501';
  end if;
  if business.status<>'provisioning' or business.isolation_ready then
    raise exception 'Only a business still in setup can be cancelled' using errcode='55000';
  end if;
  if exists(select 1 from public.platform_owner_invitations where business_id=p_business_id and state='processing') then
    raise exception 'An admin is finishing their invitation; resolve it first' using errcode='55000';
  end if;
  begin
    delete from public.platform_owner_invitations where business_id=p_business_id;
    delete from public.business_memberships where business_id=p_business_id;
    -- The existing business_audit trigger records the deletion and its actor.
    delete from public.businesses where id=p_business_id;
  exception when foreign_key_violation then
    raise exception 'This business already has records and cannot be cancelled' using errcode='55000';
  end;
end; $$;

notify pgrst,'reload schema';
commit;
