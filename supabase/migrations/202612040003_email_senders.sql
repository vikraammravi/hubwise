-- Sending domains, managed in the console (Email): one for Hubwise (business_id null) and at most one per
-- business. A business with a verified domain sends from it; every other email uses the Hubwise domain,
-- then the EMAIL_FROM setting.
--
-- Platform administrators read them. Only the server changes them (service_role functions below, after
-- checking the administrator and reading the status from the provider); changes are audited. Also adds
-- per-business counts to platform_email_summary.
begin;

create table public.email_senders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid unique references public.businesses(id) on delete cascade,
  domain text not null unique check (domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$'),
  provider_domain_id text not null check (provider_domain_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  domain_status text not null check (domain_status ~ '^[a-z_]{1,40}$'),
  sender_address text check (sender_address is null or sender_address ~ '^[a-z0-9._+-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$'),
  -- Whether this console registered it with the provider. A domain that was already in the provider account
  -- (perhaps used by another environment) is only unlinked on removal, never deleted there.
  created_here boolean not null default true,
  checked_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references auth.users(id) on delete set null,
  -- A sender is always at its own domain.
  check (sender_address is null or split_part(sender_address, '@', 2) = domain)
);
-- One Hubwise row.
create unique index email_senders_platform on public.email_senders ((true)) where business_id is null;
alter table public.email_senders enable row level security;
revoke all on public.email_senders from public, anon, authenticated;
grant select on public.email_senders to service_role, authenticated;
create policy email_senders_read on public.email_senders for select to authenticated using (public.platform_is_administrator());

create function public.email_sender_actor_check(p_actor uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists (select 1 from public.platform_administrators a join public.profiles p on p.id = a.user_id
                 where a.user_id = p_actor and a.is_active and p.status::text = 'active') then
    raise exception 'Platform access is required' using errcode = '42501';
  end if;
end; $$;
revoke all on function public.email_sender_actor_check(uuid) from public, anon, authenticated;

-- Records an owner's domain, its status and the sender. Called only by the server (service_role), after it
-- has checked the signed-in person and read the status live from the provider, so "verified" cannot come
-- from a browser. An owner with a different domain must remove it first (55000); a domain used by another
-- owner is refused (23505). p_keep_sender keeps the current sender (status checks); a newly chosen sender
-- needs a verified domain. Sending also checks the stored status. Only adding a domain (p_allow_insert) creates
-- a row, so a status check racing a removal cannot bring the domain back; it returns null instead.
create function public.platform_save_email_sender(p_actor uuid, p_business_id uuid, p_domain text, p_provider_domain_id text,
  p_domain_status text, p_sender_address text, p_keep_sender boolean default false, p_allow_insert boolean default false, p_created_here boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare before public.email_senders%rowtype; after_row public.email_senders%rowtype; sender text; name text := lower(p_domain);
begin
  perform public.email_sender_actor_check(p_actor);
  select * into before from public.email_senders s where s.business_id is not distinct from p_business_id for update;
  if before.id is not null and before.domain <> name then
    raise exception 'Remove the current domain first' using errcode = '55000';
  end if;
  if p_keep_sender and before.id is not null then
    sender := before.sender_address;
  else
    sender := lower(p_sender_address);
    if sender is not null and p_domain_status is distinct from 'verified' then
      raise exception 'Choose a sender only after the domain is verified' using errcode = '22023';
    end if;
  end if;
  if before.id is null and not p_allow_insert then
    return null;
  end if;
  if before.id is not null then
    update public.email_senders set provider_domain_id = p_provider_domain_id, domain_status = p_domain_status, sender_address = sender,
      checked_at = clock_timestamp(), updated_at = clock_timestamp(), updated_by = p_actor
    where id = before.id returning * into after_row;
  else
    insert into public.email_senders(business_id, domain, provider_domain_id, domain_status, sender_address, created_here, checked_at, updated_by)
      values (p_business_id, name, p_provider_domain_id, p_domain_status, sender, p_created_here, clock_timestamp(), p_actor)
    returning * into after_row;
  end if;
  -- Status checks alone are not audited; a new domain or sender is.
  if before.id is null or before.sender_address is distinct from after_row.sender_address then
    insert into public.platform_audit_log(actor_id, entity_type, entity_id, operation, previous_value, next_value)
      values (p_actor, 'email_sender', coalesce(p_business_id::text, 'platform'), case when before.id is null then 'INSERT' else 'UPDATE' end,
        case when before.id is null then null else jsonb_build_object('domain', before.domain, 'sender_address', before.sender_address) end,
        jsonb_build_object('domain', after_row.domain, 'sender_address', after_row.sender_address, 'domain_status', after_row.domain_status));
  end if;
  return jsonb_build_object('domain', after_row.domain, 'provider_domain_id', after_row.provider_domain_id, 'domain_status', after_row.domain_status,
    'sender_address', after_row.sender_address, 'checked_at', after_row.checked_at);
end; $$;
revoke all on function public.platform_save_email_sender(uuid, uuid, text, text, text, text, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.platform_save_email_sender(uuid, uuid, text, text, text, text, boolean, boolean, boolean) to service_role;

-- Removes an owner's domain (after the server removed it from the provider when created_here). Returns what was removed, or null.
create function public.platform_remove_email_sender(p_actor uuid, p_business_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare removed public.email_senders%rowtype;
begin
  perform public.email_sender_actor_check(p_actor);
  delete from public.email_senders s where s.business_id is not distinct from p_business_id returning * into removed;
  if removed.id is null then return null; end if;
  insert into public.platform_audit_log(actor_id, entity_type, entity_id, operation, previous_value, next_value)
    values (p_actor, 'email_sender', coalesce(p_business_id::text, 'platform'), 'DELETE',
      jsonb_build_object('domain', removed.domain, 'sender_address', removed.sender_address), null);
  return jsonb_build_object('domain', removed.domain, 'provider_domain_id', removed.provider_domain_id, 'created_here', removed.created_here);
end; $$;
revoke all on function public.platform_remove_email_sender(uuid, uuid) from public, anon, authenticated;
grant execute on function public.platform_remove_email_sender(uuid, uuid) to service_role;

-- Where replies to Hubwise emails go (the console's own emails, and business emails without an invoice
-- email). Set in the console (Email → Sender settings); null means no reply address.
create table public.platform_email_settings (
  id boolean primary key default true check (id),
  reply_to_address text check (reply_to_address is null or (length(reply_to_address) <= 254 and reply_to_address ~ '^[^@\s<>",;]+@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$')),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.platform_email_settings enable row level security;
revoke all on public.platform_email_settings from public, anon, authenticated;
grant select on public.platform_email_settings to service_role, authenticated;
create policy platform_email_settings_read on public.platform_email_settings for select to authenticated using (public.platform_is_administrator());

create function public.platform_set_email_reply_to(p_actor uuid, p_address text)
returns text language plpgsql security definer set search_path='' as $$
declare before text; address text := nullif(lower(btrim(p_address)), '');
begin
  perform public.email_sender_actor_check(p_actor);
  select reply_to_address into before from public.platform_email_settings where id for update;
  insert into public.platform_email_settings(id, reply_to_address, updated_at, updated_by) values (true, address, clock_timestamp(), p_actor)
  on conflict (id) do update set reply_to_address = excluded.reply_to_address, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  if before is distinct from address then
    insert into public.platform_audit_log(actor_id, entity_type, entity_id, operation, previous_value, next_value)
      values (p_actor, 'email_settings', 'reply_to', 'UPDATE', jsonb_build_object('reply_to_address', before), jsonb_build_object('reply_to_address', address));
  end if;
  return address;
end; $$;
revoke all on function public.platform_set_email_reply_to(uuid, text) from public, anon, authenticated;
grant execute on function public.platform_set_email_reply_to(uuid, text) to service_role;

-- What the provider reported as used of its sending quota after each send (Resend: x-resend-monthly-quota,
-- and x-resend-daily-quota on the free plan). Counts the whole provider account, so every environment.
alter table public.email_log
  add column provider_month_used integer check (provider_month_used is null or provider_month_used >= 0),
  add column provider_day_used integer check (provider_day_used is null or provider_day_used >= 0);

-- Counts only: today's sends (Toronto day, as the daily cap), the last 7 days by status and reason, sends per
-- Toronto day for the last 30 days (the log's retention), and per business and for Hubwise's own emails:
-- today's sends, sends and failures in the last 30 days, and the last send.
create or replace function public.platform_email_summary() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare day_start timestamptz := date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto';
begin
  if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode = '42501'; end if;
  return (with recent as (
      select * from public.email_log where created_at >= day_start - interval '29 days'
    ), owners as (
      select business_id,
        count(*) filter (where status = 'sent' and created_at >= day_start) as sent_today,
        count(*) filter (where status = 'sent') as sent_30d,
        count(*) filter (where status in ('failed', 'skipped_limit', 'not_configured')) as not_delivered_30d,
        max(created_at) filter (where status = 'sent') as last_sent_at
      from recent group by business_id
    )
    select jsonb_build_object(
      'sent_today', (select count(*) from recent where status = 'sent' and created_at >= day_start),
      'week', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'status', status, 'reason', reason, 'count', total, 'latest', latest) order by latest desc)
        from (select kind, status, reason, count(*) as total, max(created_at) as latest from recent
              where created_at >= now() - interval '7 days' group by kind, status, reason) grouped), '[]'::jsonb),
      'days', (select jsonb_agg(jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'),
          'sent', (select count(*) from recent where status = 'sent' and (created_at at time zone 'America/Toronto')::date = day),
          'not_delivered', (select count(*) from recent where status in ('failed', 'skipped_limit', 'not_configured') and (created_at at time zone 'America/Toronto')::date = day)) order by day)
        from generate_series((now() at time zone 'America/Toronto')::date - 29, (now() at time zone 'America/Toronto')::date, interval '1 day') as series(day_at), lateral (select day_at::date as day) d),
      'businesses', coalesce((select jsonb_agg(jsonb_build_object('business_id', business_id, 'sent_today', sent_today, 'sent_30d', sent_30d,
          'not_delivered_30d', not_delivered_30d, 'last_sent_at', last_sent_at)) from owners where business_id is not null), '[]'::jsonb),
      'platform', coalesce((select jsonb_build_object('sent_today', sent_today, 'sent_30d', sent_30d, 'not_delivered_30d', not_delivered_30d, 'last_sent_at', last_sent_at)
        from owners where business_id is null), jsonb_build_object('sent_today', 0, 'sent_30d', 0, 'not_delivered_30d', 0, 'last_sent_at', null)),
      -- Sent since midnight UTC (the provider's daily quota day) by this environment.
      'sent_today_utc', (select count(*) from recent where status = 'sent' and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'),
      'provider_quota', (select jsonb_build_object('month_used', provider_month_used, 'day_used', provider_day_used, 'observed_at', created_at)
        from recent where provider_month_used is not null or provider_day_used is not null order by created_at desc limit 1)
    ));
end; $$;

-- One business's emails for its view in the console: sends per Toronto day for the last 30 days, and
-- emails not delivered in the last 7 days by kind and reason. Counts only.
create function public.platform_email_business_summary(p_business_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'America/Toronto')::date;
begin
  if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode = '42501'; end if;
  return (with recent as (
      select * from public.email_log where business_id = p_business_id and created_at >= (today - 29)::timestamp at time zone 'America/Toronto'
    )
    select jsonb_build_object(
      'days', (select jsonb_agg(jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'),
          'sent', (select count(*) from recent where status = 'sent' and (created_at at time zone 'America/Toronto')::date = day),
          'not_delivered', (select count(*) from recent where status in ('failed', 'skipped_limit', 'not_configured') and (created_at at time zone 'America/Toronto')::date = day)) order by day)
        from (select (today - offset_days) as day from generate_series(0, 29) as offset_days) series),
      'week', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'status', status, 'reason', reason, 'count', total, 'latest', latest) order by latest desc)
        from (select kind, status, reason, count(*) as total, max(created_at) as latest from recent
              where created_at >= now() - interval '7 days' and status <> 'sent' group by kind, status, reason) grouped), '[]'::jsonb)
    ));
end; $$;
revoke all on function public.platform_email_business_summary(uuid) from public, anon;
grant execute on function public.platform_email_business_summary(uuid) to authenticated;

commit;
