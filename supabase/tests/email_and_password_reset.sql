-- Run only inside a rolled-back transaction after 202612040001_email_and_password_reset.sql.
do $$
declare
  actor uuid; member uuid; aaha uuid; summary jsonb; blocked boolean; token_id uuid;
  hash text := encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex');
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id = a.user_id
    where a.is_active and p.status::text = 'active' limit 1;
  select m.user_id into strict member from public.business_memberships m join public.profiles p on p.id = m.user_id
    where m.status::text = 'active' and not exists (select 1 from public.platform_administrators a where a.user_id = m.user_id and a.is_active) limit 1;
  select id into strict aaha from public.businesses where slug in ('aaha','ahaa');

  -- The server (service_role) writes reset links and the email log.
  execute 'set local role service_role';
  insert into public.password_reset_tokens(user_id, business_id, token_hash, expires_at)
    values (member, aaha, hash, clock_timestamp() + interval '1 hour') returning id into token_id;
  insert into public.email_log(kind, business_id, recipient_hash, provider, provider_id, status, reason) values
    ('password_reset', aaha, hash, 'resend', 'fixture', 'sent', null),
    ('invoice_sent', aaha, hash, 'resend', null, 'failed', 'service_error'),
    ('test', null, hash, 'resend', null, 'skipped_limit', 'daily_cap');
  -- A claim is one update: the second finds nothing.
  update public.password_reset_tokens set used_at = clock_timestamp() where id = token_id and used_at is null;
  if (select count(*) from public.password_reset_tokens where id = token_id and used_at is null) <> 0 then raise exception 'Link was not claimed'; end if;
  execute 'reset role';

  -- Links may not last longer than two hours; sent rows carry no reason, failed rows always do.
  blocked := false;
  begin
    insert into public.password_reset_tokens(user_id, token_hash, expires_at) values (member, repeat('a', 64), clock_timestamp() + interval '3 hours');
  exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'A long-lived link was accepted'; end if;
  blocked := false;
  begin
    insert into public.email_log(kind, recipient_hash, provider, status, reason) values ('test', hash, 'resend', 'failed', null);
  exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'A failure without a reason was accepted'; end if;

  -- Signed-in people can read neither table directly.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', member::text, true);
  blocked := false;
  begin perform 1 from public.password_reset_tokens limit 1; exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Reset links are readable by members'; end if;
  blocked := false;
  begin perform 1 from public.email_log limit 1; exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Email log is readable by members'; end if;
  -- Only platform administrators get the summary.
  blocked := false;
  begin perform public.platform_email_summary(); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A member read the email summary'; end if;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  summary := public.platform_email_summary();
  if (summary->>'sent_today')::int < 1 then raise exception 'Sent today not counted: %', summary; end if;
  if not exists (select 1 from jsonb_array_elements(summary->'week') row where row->>'kind' = 'invoice_sent' and row->>'reason' = 'service_error' and (row->>'count')::int >= 1) then
    raise exception 'Weekly failures missing: %', summary;
  end if;
  execute 'reset role';

  -- "hubwise" is now a reserved business address.
  blocked := false;
  begin insert into public.businesses(name, slug) values ('Reserved fixture', 'hubwise'); exception when sqlstate '22023' then blocked := true; end;
  if not blocked then raise exception 'The hubwise address was accepted'; end if;
end $$;
