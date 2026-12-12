-- Hardening for Hubwise email (follows 202612040001_email_and_password_reset).
--
-- reserve_email: counts and reserves a place under today's cap in one locked step, so parallel requests
-- cannot all pass the check. Password emails have their own smaller share, so invoices keep the rest.
-- A reserved row is 'sending' until the server records the result.
--
-- issue_password_reset: checks the per-account and per-address limits, ends older links and creates the
-- new one in one locked step.
--
-- end_user_sessions: signs an account out everywhere after a password reset (refresh tokens and sessions;
-- already-issued access tokens expire on their own within the hour).
--
-- All three are for the server (service_role) only.
begin;

alter table public.email_log drop constraint email_log_status_check, drop constraint email_log_check;
alter table public.email_log
  add constraint email_log_status_check check (status in ('sending','sent','failed','skipped_limit','not_configured')),
  add constraint email_log_reason_matches_status check ((status in ('sending','sent')) = (reason is null));
grant update on public.email_log to service_role;

create function public.reserve_email(p_kind text, p_business_id uuid, p_recipient_hash text, p_provider text,
  p_day_start timestamptz, p_daily_cap integer, p_password_cap integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare used integer; password_used integer; reserved uuid;
begin
  if p_day_start > now() or p_day_start < now() - interval '25 hours' or p_daily_cap < 0 or p_password_cap < 0 then
    raise exception 'Invalid email allowance' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('hubwise-email-daily-cap'));
  select count(*), count(*) filter (where kind in ('password_reset','password_changed'))
    into used, password_used
    from public.email_log where status in ('sending','sent') and created_at >= p_day_start;
  if used >= p_daily_cap or (p_kind in ('password_reset','password_changed') and password_used >= p_password_cap) then
    insert into public.email_log(kind, business_id, recipient_hash, provider, status, reason)
      values (p_kind, p_business_id, p_recipient_hash, p_provider, 'skipped_limit', 'daily_cap');
    return null;
  end if;
  insert into public.email_log(kind, business_id, recipient_hash, provider, status, reason)
    values (p_kind, p_business_id, p_recipient_hash, p_provider, 'sending', null) returning id into reserved;
  return reserved;
end; $$;

create function public.issue_password_reset(p_user_id uuid, p_business_id uuid, p_token_hash text, p_request_hash text,
  p_expires_at timestamptz, p_per_account integer, p_per_address integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare stamp timestamptz := clock_timestamp();
begin
  -- Always the account first, then the network address: no two requests wait on each other in a cycle.
  perform pg_advisory_xact_lock(hashtext('hubwise-reset-account:' || p_user_id::text));
  if p_request_hash is not null then perform pg_advisory_xact_lock(hashtext('hubwise-reset-address:' || p_request_hash)); end if;
  if (select count(*) from public.password_reset_tokens where user_id = p_user_id and created_at >= stamp - interval '1 hour') >= p_per_account then return false; end if;
  if p_request_hash is not null and (select count(*) from public.password_reset_tokens where request_hash = p_request_hash and created_at >= stamp - interval '1 hour') >= p_per_address then return false; end if;
  update public.password_reset_tokens set used_at = stamp where user_id = p_user_id and used_at is null;
  insert into public.password_reset_tokens(user_id, business_id, token_hash, request_hash, created_at, expires_at)
    values (p_user_id, p_business_id, p_token_hash, p_request_hash, stamp, p_expires_at);
  return true;
end; $$;

create function public.end_user_sessions(p_user_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  delete from auth.refresh_tokens where user_id = p_user_id::text;
  delete from auth.sessions where user_id = p_user_id;
end; $$;

revoke all on function public.reserve_email(text, uuid, text, text, timestamptz, integer, integer),
  public.issue_password_reset(uuid, uuid, text, text, timestamptz, integer, integer),
  public.end_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.reserve_email(text, uuid, text, text, timestamptz, integer, integer),
  public.issue_password_reset(uuid, uuid, text, text, timestamptz, integer, integer),
  public.end_user_sessions(uuid) to service_role;

commit;
