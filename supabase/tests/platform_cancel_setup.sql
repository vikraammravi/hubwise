-- Run only inside a rolled-back transaction after 202611280002_platform_cancel_setup.sql.
do $$
declare
  actor uuid; owner_id uuid; owner_email text; aaha uuid; invited uuid; assigned uuid; with_record uuid; activated uuid; blocked boolean;
  suffix text := replace(gen_random_uuid()::text, '-', '');
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id = a.user_id
    where a.is_active and p.status::text = 'active' limit 1;
  select p.id, p.email into strict owner_id, owner_email from public.profiles p where p.status::text = 'active' and p.email is not null
    and not exists (select 1 from public.platform_administrators a where a.user_id = p.id and a.is_active) limit 1;
  select id into strict aaha from public.businesses where slug in ('aaha','ahaa');

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  invited := (public.platform_create_business('Invited fixture', 'cancel-inv-' || suffix)->>'id')::uuid;
  assigned := (public.platform_create_business('Assigned fixture', 'cancel-own-' || suffix)->>'id')::uuid;
  with_record := (public.platform_create_business('Record fixture', 'cancel-rec-' || suffix)->>'id')::uuid;
  activated := (public.platform_create_business('Activated fixture', 'cancel-act-' || suffix)->>'id')::uuid;
  perform public.platform_update_business_branding(invited, 'Invited Co', '#0ea5e9', null);
  perform public.platform_update_business_invoice_contact(invited, 'Invited Co Ltd', null, null, null);
  perform public.platform_set_business_ai_scan(invited, false, 10);
  perform public.platform_assign_initial_owner(assigned, owner_email);
  perform public.platform_assign_initial_owner(activated, owner_email);
  perform public.activate_platform_business(activated);

  -- An outstanding invitation and a branch record are added directly for the fixtures.
  execute 'reset role';
  insert into public.platform_owner_invitations(business_id, issued_by, name, email, token_hash, expires_at)
    values (invited, actor, 'Invited Admin', 'invited@example.invalid', encode(sha256(convert_to(suffix, 'UTF8')), 'hex'), clock_timestamp() + interval '1 day');
  insert into public.locations(name, is_central, business_id) values ('Record fixture location', true, with_record);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);

  -- Invited, branded, configured but not activated: cancelled, invitation removed, audited.
  perform public.platform_delete_business(invited);
  execute 'reset role';
  if exists (select 1 from public.businesses where id = invited) or exists (select 1 from public.platform_owner_invitations where business_id = invited) then
    raise exception 'Invited setup was not cancelled';
  end if;
  if not exists (select 1 from public.platform_audit_log where entity_type = 'businesses' and entity_id = invited::text and operation = 'DELETE' and actor_id = actor) then
    raise exception 'Cancellation was not audited';
  end if;

  -- Admin assigned but not activated: cancelled; the admin's account stays.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform public.platform_delete_business(assigned);
  execute 'reset role';
  if exists (select 1 from public.businesses where id = assigned) or exists (select 1 from public.business_memberships where business_id = assigned) then
    raise exception 'Assigned setup was not cancelled';
  end if;
  if not exists (select 1 from public.profiles where id = owner_id) then raise exception 'Admin account was removed'; end if;

  -- A setup whose invitation is being redeemed is refused until it is resolved.
  execute 'reset role';
  insert into public.platform_owner_invitations(business_id, issued_by, name, email, token_hash, expires_at, state, claim_id)
    values (with_record, actor, 'Redeeming Admin', 'redeeming@example.invalid', encode(sha256(convert_to(suffix || 'r', 'UTF8')), 'hex'), clock_timestamp() + interval '1 day', 'processing', gen_random_uuid());
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  blocked := false;
  begin perform public.platform_delete_business(with_record); exception when object_not_in_prerequisite_state then blocked := true; end;
  if not blocked then raise exception 'A setup being redeemed was cancelled'; end if;
  execute 'reset role';
  delete from public.platform_owner_invitations where business_id=with_record;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);

  -- A setup with any record is refused and left intact.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  blocked := false;
  begin perform public.platform_delete_business(with_record); exception when object_not_in_prerequisite_state then blocked := true; end;
  execute 'reset role';
  if not blocked or not exists (select 1 from public.businesses where id = with_record) then raise exception 'Setup with records was cancelled'; end if;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);

  -- Activated businesses and Aaha are refused.
  blocked := false;
  begin perform public.platform_delete_business(activated); exception when object_not_in_prerequisite_state then blocked := true; end;
  execute 'reset role';
  if not blocked or not exists (select 1 from public.business_memberships where business_id = activated) then raise exception 'Activated business was cancelled'; end if;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  blocked := false;
  begin perform public.platform_delete_business(aaha); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Aaha protection failed'; end if;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  blocked := false;
  begin perform public.platform_delete_business(with_record); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Non-platform user cancelled a setup'; end if;
end $$;
