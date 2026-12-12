-- Run only inside a rolled-back transaction after 202612040002_email_limits_and_sessions.sql.
do $$
declare
  member uuid; day_start timestamptz := now() - interval '1 hour'; first uuid; blocked boolean; issued boolean;
  hash text := encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex');
begin
  select m.user_id into strict member from public.business_memberships m where m.status::text = 'active' limit 1;
  execute 'set local role service_role';
  -- The cap counts reserved and sent emails; password emails stop at their own share.
  first := public.reserve_email('password_reset', null, hash, 'resend', day_start, 1000, (select count(*)::int + 1 from public.email_log where kind in ('password_reset','password_changed') and status in ('sending','sent') and created_at >= day_start));
  if first is null then raise exception 'First reservation refused'; end if;
  if public.reserve_email('password_changed', null, hash, 'resend', day_start, 1000, (select count(*)::int from public.email_log where kind in ('password_reset','password_changed') and status in ('sending','sent') and created_at >= day_start)) is not null then
    raise exception 'Password share not enforced';
  end if;
  if public.reserve_email('invoice_sent', null, hash, 'resend', day_start, 1000, 0) is null then raise exception 'Invoices blocked by the password share'; end if;
  if public.reserve_email('test', null, hash, 'resend', day_start, 0, 0) is not null then raise exception 'Daily cap not enforced'; end if;
  update public.email_log set status = 'sent', provider_id = 'fixture' where id = first;

  -- Per-account limit and one live link at a time.
  for i in 1..3 loop
    issued := public.issue_password_reset(member, null, encode(sha256(convert_to(i::text || hash, 'UTF8')), 'hex'), null, clock_timestamp() + interval '1 hour', 3, 10);
    if not issued then raise exception 'Link % refused', i; end if;
  end loop;
  if public.issue_password_reset(member, null, encode(sha256(convert_to('4' || hash, 'UTF8')), 'hex'), null, clock_timestamp() + interval '1 hour', 3, 10) then raise exception 'Per-account limit not enforced'; end if;
  if (select count(*) from public.password_reset_tokens where user_id = member and used_at is null) <> 1 then raise exception 'Older links not ended'; end if;

  perform public.end_user_sessions(member);
  execute 'reset role';
  if exists (select 1 from auth.sessions where user_id = member) or exists (select 1 from auth.refresh_tokens where user_id = member::text) then raise exception 'Sessions not ended'; end if;

  -- Not callable by signed-in people.
  execute 'set local role authenticated';
  blocked := false;
  begin perform public.end_user_sessions(member); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Members can end sessions'; end if;
  execute 'reset role';
  execute 'set local role anon';
  blocked := false;
  begin perform public.platform_email_summary(); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Anonymous callers read the email summary'; end if;
  execute 'reset role';
end $$;
