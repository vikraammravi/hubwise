-- Fixes from the independent review of the email release (follows 202612050003_email_templates).
--
-- 1. Ahaa's registry slug "ahaa" is reserved as well as its address "aaha": once Ahaa is deleted, no new
--    business can take either and receive Ahaa's links. Existing rows are left unchanged by this guard.
-- 2. send_weekly_invoice_reporting: sends like send_weekly_invoice and also says whether this call sent it,
--    read under the same locks, so two overlapping sends email the branch managers only once.
-- 3. reserve_email: password emails keep their share of the day (invoices cannot use it), and each business
--    (or the console) has its own smaller password share, so requests aimed at one cannot stop the others.
-- 4. note_password_reset_request: every reset request counts against its network address, before any
--    account lookup, including requests for addresses that match no account.
-- All functions except send_weekly_invoice_reporting are for the server (service_role) only.
-- Apply this before deploying the app that uses it: the old 7-argument reserve_email is kept (calling the new
-- one) so the running app keeps sending until the new code is live. A later migration drops it.
begin;
grant create on schema public to ahaa_operations;

create or replace function public.guard_reserved_business_address() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.slug is not distinct from old.slug then
    return new;
  end if;

  if new.slug in ('aaha', 'ahaa', 'accept-invite', 'activate-account', 'admin', 'api', 'auth', 'b', 'branch',
                  'employee', 'forgot-password', 'hubwise', 'login', 'set-password', 'superadmin', 'workspaces') then
    raise exception 'That business address is reserved. Choose a different address.' using errcode = '22023';
  end if;

  return new;
end;
$$;
revoke all on function public.guard_reserved_business_address() from public, anon, authenticated;

create function public.send_weekly_invoice_reporting(p_invoice_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare was_sent boolean; stamp timestamptz;
begin
  if public."current_role"() is distinct from 'CENTRAL_ADMIN' then raise exception 'Only an active admin can send weekly invoices.'; end if;
  -- Same lock order as send_weekly_invoice (orders, then the invoice); the locks are held until the end.
  perform 1 from public.orders where weekly_invoice_id = p_invoice_id order by id for update;
  select sent_revision = revision into was_sent from public.weekly_invoices where id = p_invoice_id for update;
  stamp := public.send_weekly_invoice(p_invoice_id);
  return jsonb_build_object('sent_at', stamp, 'published', not coalesce(was_sent, false));
end; $$;
-- Owned like send_weekly_invoice, so row-level security applies inside it: an admin of one business cannot
-- lock another business's invoice.
alter function public.send_weekly_invoice_reporting(uuid) owner to ahaa_operations;
revoke all on function public.send_weekly_invoice_reporting(uuid) from public, anon;
grant execute on function public.send_weekly_invoice_reporting(uuid) to authenticated;

create function public.reserve_email(p_kind text, p_business_id uuid, p_recipient_hash text, p_provider text,
  p_day_start timestamptz, p_daily_cap integer, p_password_cap integer, p_scope_password_cap integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare used integer; password_used integer; scope_password_used integer; reserved uuid;
  is_password boolean := p_kind in ('password_reset','password_changed');
begin
  if p_day_start > now() or p_day_start < now() - interval '25 hours' or p_daily_cap < 0
     or p_password_cap < 0 or p_password_cap > p_daily_cap or p_scope_password_cap < 0 then
    raise exception 'Invalid email allowance' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('hubwise-email-daily-cap'));
  select count(*),
         count(*) filter (where kind in ('password_reset','password_changed')),
         count(*) filter (where kind in ('password_reset','password_changed') and business_id is not distinct from p_business_id)
    into used, password_used, scope_password_used
    from public.email_log where status in ('sending','sent') and created_at >= p_day_start;
  if used >= p_daily_cap
     or (is_password and (password_used >= p_password_cap or scope_password_used >= p_scope_password_cap))
     or (not is_password and used - password_used >= p_daily_cap - p_password_cap) then
    insert into public.email_log(kind, business_id, recipient_hash, provider, status, reason)
      values (p_kind, p_business_id, p_recipient_hash, p_provider, 'skipped_limit', 'daily_cap');
    return null;
  end if;
  insert into public.email_log(kind, business_id, recipient_hash, provider, status, reason)
    values (p_kind, p_business_id, p_recipient_hash, p_provider, 'sending', null) returning id into reserved;
  return reserved;
end; $$;

-- The running app's call until the new code is deployed: each business's password share equals the whole share.
create or replace function public.reserve_email(p_kind text, p_business_id uuid, p_recipient_hash text, p_provider text,
  p_day_start timestamptz, p_daily_cap integer, p_password_cap integer) returns uuid
language sql security definer set search_path='' as $$
  select public.reserve_email(p_kind, p_business_id, p_recipient_hash, p_provider, p_day_start, p_daily_cap, p_password_cap, p_password_cap);
$$;
revoke all on function public.reserve_email(text, uuid, text, text, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_email(text, uuid, text, text, timestamptz, integer, integer) to service_role;

create table public.password_reset_requests (
  id bigint generated always as identity primary key,
  request_hash text not null check (length(request_hash) between 16 and 128),
  created_at timestamptz not null default now()
);
create index password_reset_requests_hash_time on public.password_reset_requests (request_hash, created_at);
alter table public.password_reset_requests enable row level security;
revoke all on public.password_reset_requests from public, anon, authenticated;
grant select, insert, delete on public.password_reset_requests to service_role;

create function public.note_password_reset_request(p_request_hash text, p_per_hour integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare stamp timestamptz := clock_timestamp();
begin
  if p_request_hash is null or length(p_request_hash) not between 16 and 128 or p_per_hour < 1 then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('hubwise-reset-request:' || p_request_hash));
  delete from public.password_reset_requests where request_hash = p_request_hash and created_at < stamp - interval '1 hour';
  if (select count(*) from public.password_reset_requests where request_hash = p_request_hash) >= p_per_hour then return false; end if;
  insert into public.password_reset_requests(request_hash, created_at) values (p_request_hash, stamp);
  return true;
end; $$;

revoke all on function public.reserve_email(text, uuid, text, text, timestamptz, integer, integer, integer),
  public.note_password_reset_request(text, integer) from public, anon, authenticated;
grant execute on function public.reserve_email(text, uuid, text, text, timestamptz, integer, integer, integer),
  public.note_password_reset_request(text, integer) to service_role;

revoke create on schema public from ahaa_operations;
notify pgrst, 'reload schema';
commit;
