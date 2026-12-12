-- Run only inside a rolled-back transaction after 202612050003_email_templates.sql.
do $$
declare actor uuid; member uuid; business uuid; saved jsonb; blocked boolean; seen int;
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id = a.user_id
    where a.is_active and p.status::text = 'active' limit 1;
  select m.user_id, m.business_id into strict member, business from public.business_memberships m where m.status::text = 'active'
    and not exists (select 1 from public.platform_administrators a where a.user_id = m.user_id and a.is_active) limit 1;

  execute 'set local role authenticated';
  -- Business members cannot change or read templates.
  perform set_config('request.jwt.claim.sub', member::text, true);
  blocked := false;
  begin perform public.platform_save_email_template(null, 'password_reset', 's', 'h', 'b', 'x', ''); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A business member saved a template'; end if;

  -- Administrators save the default and a business's own, and saving again updates in place.
  perform set_config('request.jwt.claim.sub', actor::text, true);
  saved := public.platform_save_email_template(null, 'password_reset', ' Reset {business} ', 'Heading', 'Body', 'Go', null);
  if saved->>'subject' <> 'Reset {business}' or saved->>'footer' <> '' then raise exception 'Default not stored: %', saved; end if;
  perform public.platform_save_email_template(business, 'password_reset', 'Own', 'Heading', 'Body', 'Go', 'Footer');
  perform public.platform_save_email_template(business, 'password_reset', 'Own again', 'Heading', 'Body', 'Go', 'Footer');
  select count(*) into seen from public.email_templates where kind = 'password_reset';
  if seen <> 2 then raise exception 'Expected 2 rows, saw %', seen; end if;
  if (select subject from public.email_templates where business_id = business and kind = 'password_reset') <> 'Own again' then raise exception 'Not updated'; end if;

  -- Bounds: unknown kinds, empty text and long text are refused.
  blocked := false;
  begin perform public.platform_save_email_template(null, 'welcome', 's', 'h', 'b', 'x', ''); exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'An unknown kind was saved'; end if;
  blocked := false;
  begin perform public.platform_save_email_template(null, 'invoice_sent', '  ', 'h', 'b', 'x', ''); exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'An empty subject was saved'; end if;
  blocked := false;
  begin perform public.platform_save_email_template(null, 'invoice_sent', 's', 'h', 'b', repeat('x', 41), ''); exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'A long button was saved'; end if;

  -- Administrators read them; members do not.
  select count(*) into seen from public.email_templates;
  if seen <> 2 then raise exception 'Administrator sees % rows', seen; end if;
  perform set_config('request.jwt.claim.sub', member::text, true);
  select count(*) into seen from public.email_templates;
  if seen <> 0 then raise exception 'A member read templates'; end if;

  -- Resetting removes only the one asked for.
  perform set_config('request.jwt.claim.sub', actor::text, true);
  if not public.platform_reset_email_template(business, 'password_reset') then raise exception 'Reset found nothing'; end if;
  if public.platform_reset_email_template(business, 'password_reset') then raise exception 'Reset twice'; end if;
  if not exists (select 1 from public.email_templates where business_id is null and kind = 'password_reset') then raise exception 'Default removed'; end if;
  execute 'reset role';

  if (select count(*) from public.platform_audit_log where entity_type = 'email_templates') < 3 then raise exception 'Changes were not audited'; end if;
  raise notice 'Email templates: access, saving, bounds, reading and reset passed';
end $$;
