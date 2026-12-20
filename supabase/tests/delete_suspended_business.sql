-- Run only inside a rolled-back transaction after 202612050002_manage_founding_business.sql.
-- Uses the business with the most records (Aaha on staging; renamed and suspended inside the transaction), so the
-- delete is proven against real orders, invoices, receipts, catalog and branches.
do $$
declare actor uuid; member uuid; target uuid; active_other uuid; blocked boolean; receipts text[]; leftover int;
  people int; people_after int; receipt_count int; logs int;
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id = a.user_id
    where a.is_active and p.status::text = 'active' limit 1;
  select b.id into strict target from public.businesses b order by (select count(*) from public.orders o where o.business_id = b.id) desc limit 1;
  select m.user_id into strict member from public.business_memberships m where m.business_id = target and m.status::text = 'active'
    and not exists (select 1 from public.platform_administrators a where a.user_id = m.user_id and a.is_active) limit 1;
  select count(*) into people from public.profiles;
  select count(*) into receipt_count from public.purchase_receipts where business_id = target and file_path is not null;
  select count(*) into logs from public.email_log where business_id = target;

  -- The founding business (Aaha) is suspended and restored like any business.
  perform set_config('request.jwt.claim.sub', actor::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_business_access(target, true);
  if (select status from public.businesses where id = target) <> 'suspended' then raise exception 'Not suspended'; end if;
  perform public.platform_set_business_access(target, false);
  if (select status from public.businesses where id = target) <> 'active' then raise exception 'Not restored'; end if;
  perform public.platform_set_business_access(target, true);
  execute 'reset role';

  -- From here on the business stands in for any suspended business.
  update public.businesses set slug = 'rehearsal-delete-target' where id = target;

  -- Only platform administrators.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', member::text, true);
  blocked := false;
  begin perform public.platform_delete_suspended_business(target); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A business member deleted the business'; end if;

  -- Only a suspended business.
  perform set_config('request.jwt.claim.sub', actor::text, true);
  execute 'reset role';
  update public.businesses set status = 'active' where id = target;
  execute 'set local role authenticated';
  blocked := false;
  begin perform public.platform_delete_suspended_business(target); exception when sqlstate '55000' then blocked := true; end;
  if not blocked then raise exception 'An active business was deleted'; end if;
  execute 'reset role';
  update public.businesses set status = 'suspended' where id = target;

  -- Deletes everything it has, and returns its receipt files.
  execute 'set local role authenticated';
  receipts := public.platform_delete_suspended_business(target);
  execute 'reset role';
  if coalesce(array_length(receipts, 1), 0) <> receipt_count then raise exception 'Receipt files: % of %', array_length(receipts, 1), receipt_count; end if;
  select (select count(*) from public.businesses where id = target)
    + (select count(*) from public.orders where business_id = target) + (select count(*) from public.order_lines where business_id = target)
    + (select count(*) from public.weekly_invoices where business_id = target) + (select count(*) from public.weekly_invoice_publications where business_id = target)
    + (select count(*) from public.invoice_edits where business_id = target) + (select count(*) from public.pickup_requests where business_id = target)
    + (select count(*) from public.pickup_request_lines where business_id = target) + (select count(*) from public.purchase_receipts where business_id = target)
    + (select count(*) from public.receipt_scan_outcomes where business_id = target) + (select count(*) from public.catalog_items where business_id = target)
    + (select count(*) from public.catalog_categories where business_id = target) + (select count(*) from public.catalog_units where business_id = target)
    + (select count(*) from public.catering_events where business_id = target) + (select count(*) from public.branch_inventory_counts where business_id = target)
    + (select count(*) from public.branch_inventory_lines where business_id = target) + (select count(*) from public.locations where business_id = target)
    + (select count(*) from public.business_memberships where business_id = target) + (select count(*) from public.platform_owner_invitations where business_id = target)
    + (select count(*) from public.email_senders where business_id = target) + (select count(*) from public.password_reset_tokens where business_id = target)
    + (select count(*) from public.email_log where business_id = target)
    into leftover;
  if leftover <> 0 then raise exception 'Rows left behind: %', leftover; end if;
  select count(*) into people_after from public.profiles;
  if people_after <> people then raise exception 'Sign-in profiles were removed'; end if;
  if logs > 0 and not exists (select 1 from public.email_log where business_id is null) then raise exception 'Email history was not kept'; end if;
  if not exists (select 1 from public.platform_audit_log where entity_type = 'businesses' and entity_id = target::text and operation = 'DELETE') then
    raise exception 'The deletion was not audited';
  end if;
  raise notice 'Deleted business with % receipt files; % profiles kept', receipt_count, people_after;
end $$;
