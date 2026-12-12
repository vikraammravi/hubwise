-- Hubwise-owned email and password reset (docs/password-reset-design.md).
--
-- password_reset_tokens: one-time reset links. Only a SHA-256 hash of the link's secret is stored. A link
-- belongs to one account and, for business links, to one business (null = the console). Links last an hour,
-- work once, and a new request ends the person's earlier unused links.
--
-- email_log: one row per email Hubwise tried to send (password reset, password changed, invoice, test).
-- No addresses (only a hash, for rate limits), no links and no content are stored.
--
-- Only the server (service_role) reads and writes both tables. Platform administrators read a summary of
-- email_log through platform_email_summary. Rows older than 30 days are removed by the server.
-- Release order: apply before deploying the app code. The earlier app does not use these tables.
begin;

create table public.password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  request_hash text check (request_hash is null or request_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  check (expires_at > created_at and expires_at <= created_at + interval '2 hours')
);
create index password_reset_tokens_user on public.password_reset_tokens(user_id, created_at desc);
create index password_reset_tokens_request on public.password_reset_tokens(request_hash, created_at desc);
create index password_reset_tokens_created on public.password_reset_tokens(created_at);
alter table public.password_reset_tokens enable row level security;
revoke all on public.password_reset_tokens from public, anon, authenticated;
grant select, insert, update, delete on public.password_reset_tokens to service_role;

create table public.email_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('password_reset','password_changed','invoice_sent','test')),
  business_id uuid references public.businesses(id) on delete set null,
  recipient_hash text not null check (recipient_hash ~ '^[0-9a-f]{64}$'),
  provider text not null check (provider ~ '^[a-z0-9_-]{1,30}$'),
  provider_id text check (provider_id is null or length(provider_id) <= 200),
  status text not null check (status in ('sent','failed','skipped_limit','not_configured')),
  reason text check (reason is null or reason in ('rejected','key_rejected','limit_reached','service_error','not_configured','daily_cap')),
  created_at timestamptz not null default clock_timestamp(),
  check ((status = 'sent') = (reason is null))
);
create index email_log_created on public.email_log(created_at desc);
create index email_log_recipient on public.email_log(recipient_hash, created_at desc);
alter table public.email_log enable row level security;
revoke all on public.email_log from public, anon, authenticated;
grant select, insert, delete on public.email_log to service_role;

-- Counts only: today's sends (Toronto day, as the daily cap), and the last 7 days by status and reason.
create function public.platform_email_summary() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare day_start timestamptz := date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto';
begin
  if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'sent_today', (select count(*) from public.email_log where status = 'sent' and created_at >= day_start),
    'week', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'status', status, 'reason', reason, 'count', total, 'latest', latest) order by latest desc)
      from (select kind, status, reason, count(*) as total, max(created_at) as latest from public.email_log
            where created_at >= now() - interval '7 days' group by kind, status, reason) grouped), '[]'::jsonb)
  );
end; $$;
revoke all on function public.platform_email_summary() from public, anon;
grant execute on function public.platform_email_summary() to authenticated;

-- The console signs in at /hubwise, so no business may take that address (keeps the list in sync with
-- src/features/workspaces/business-address.ts). Existing rows are left unchanged by this guard.
create or replace function public.guard_reserved_business_address() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.slug is not distinct from old.slug then
    return new;
  end if;

  if new.slug in ('aaha', 'accept-invite', 'activate-account', 'admin', 'api', 'auth', 'b', 'branch',
                  'employee', 'forgot-password', 'hubwise', 'login', 'set-password', 'superadmin', 'workspaces') then
    raise exception 'That business address is reserved. Choose a different address.' using errcode = '22023';
  end if;

  return new;
end;
$$;
revoke all on function public.guard_reserved_business_address() from public, anon, authenticated;

commit;
