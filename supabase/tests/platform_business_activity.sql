-- Run only inside a rolled-back transaction after 202611280001_platform_business_activity.sql.
do $$
declare
  actor uuid; outsider uuid; fixture uuid; other uuid; events jsonb; blocked boolean;
  fixture_slug text := 'activity-' || replace(gen_random_uuid()::text,'-','');
begin
  select a.user_id into actor from public.platform_administrators a join public.profiles p on p.id=a.user_id
    where a.is_active and p.status::text='active' limit 1;
  select id into outsider from public.profiles where status::text='active'
    and not exists(select 1 from public.platform_administrators a where a.user_id=profiles.id and a.is_active) limit 1;
  if actor is null or outsider is null then raise exception 'Activity test prerequisites unavailable'; end if;
  if has_function_privilege('anon','public.platform_business_activity(uuid,integer)','EXECUTE') then raise exception 'Anonymous users can read activity'; end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub',actor::text,true);
  fixture := (public.platform_create_business('Activity fixture', fixture_slug)->>'id')::uuid;
  other := (public.platform_create_business('Other fixture', fixture_slug || '-x')->>'id')::uuid;
  perform public.platform_update_business_branding(fixture,'Activity Co','#0ea5e9',null);
  perform public.platform_update_business_invoice_contact(fixture,'Activity Co Ltd',null,null,null);

  events := public.platform_business_activity(fixture, 50);
  if jsonb_array_length(events) < 3 then raise exception 'Expected create and two updates: %', events; end if;
  -- One transaction shares one timestamp, so check the events regardless of their order here.
  if not exists(select 1 from jsonb_array_elements(events) e where e->>'operation'='UPDATE' and e->'changed' ? 'settings.invoice_contact') then raise exception 'Invoice change not reported: %', events; end if;
  if not exists(select 1 from jsonb_array_elements(events) e where e->>'operation'='UPDATE' and e->'changed' ? 'settings.branding') then raise exception 'Branding change not reported: %', events; end if;
  if not exists(select 1 from jsonb_array_elements(events) e where e->>'operation'='INSERT' and e->>'type'='businesses') then raise exception 'Creation not reported: %', events; end if;
  if events::text ~ '(Activity Co Ltd|#0ea5e9)' then raise exception 'Activity exposes setting values'; end if;
  if exists(select 1 from jsonb_array_elements(events) e where e->>'actor' is null) then raise exception 'Actor email missing'; end if;
  -- Another business's events never appear, and the limit is respected.
  if exists(select 1 from jsonb_array_elements(public.platform_business_activity(other, 50)) e where e->'changed' ? 'settings.branding') then raise exception 'Events leaked across businesses'; end if;
  if jsonb_array_length(public.platform_business_activity(fixture, 1)) <> 1 then raise exception 'Limit ignored'; end if;

  perform set_config('request.jwt.claim.sub',outsider::text,true);
  blocked := false;
  begin perform public.platform_business_activity(fixture, 10); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Non-platform user read activity'; end if;
end $$;
