-- AI scan outcomes: one row per scan attempt (worked, or failed with a reason), so the superadmin
-- console can tell an Azure outage from an unreadable photo. No receipt details, file names or
-- people are stored. Only the server (service_role) writes; only platform administrators read, and
-- only through the summary function.
--
-- finish_receipt_scan closes one attempt, identified by the receipt and its scan start time: it
-- sets a failed status, records the outcome once, and gives the allowance back when the caller says
-- the attempt never used Azure, at most 10 times per person per Toronto day so retries stay bounded.
-- It returns 'refunded', 'recorded', or null when there was nothing to close.
-- Attempts from before this change are backfilled from each receipt's last scan, reason 'unknown'.
-- Release order: apply before deploying the app code. The earlier app keeps working without it.
begin;

create table public.receipt_scan_outcomes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  receipt_id uuid not null references public.purchase_receipts(id) on delete cascade,
  started_at timestamptz not null,
  succeeded boolean not null,
  reason text check (reason in ('not_configured','key_rejected','access_blocked','limit_reached','service_error','file_rejected','interrupted','unknown')),
  refunded boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  unique (receipt_id, started_at),
  check (succeeded = (reason is null)),
  check (not (succeeded and refunded))
);
create index receipt_scan_outcomes_recent on public.receipt_scan_outcomes(started_at desc);
create index receipt_scan_outcomes_business on public.receipt_scan_outcomes(business_id, started_at desc);
alter table public.receipt_scan_outcomes enable row level security;
revoke all on public.receipt_scan_outcomes from public, anon, authenticated;
grant select, insert on public.receipt_scan_outcomes to service_role;

insert into public.receipt_scan_outcomes(business_id, receipt_id, started_at, succeeded, reason)
select business_id, id, scan_started_at, scan_status='SUCCEEDED', case when scan_status='FAILED' then 'unknown' end
  from public.purchase_receipts where scan_started_at is not null and scan_status in ('SUCCEEDED','FAILED');

create function public.finish_receipt_scan(p_business_id uuid, p_receipt_id uuid, p_started_at timestamptz, p_succeeded boolean, p_reason text default null, p_refund_user uuid default null, p_unsent_only boolean default false)
returns text language plpgsql security definer set search_path='' as $$
declare
 receipt public.purchase_receipts%rowtype;
 month_key text; day_key text; refund_key text; usage jsonb; refund boolean := false;
begin
 -- Same lock as reserve_receipt_scan_for_business, so counters never race.
 perform pg_advisory_xact_lock(730030003);
 select * into receipt from public.purchase_receipts
  where id=p_receipt_id and business_id=p_business_id and scan_started_at=p_started_at for update;
 if not found then return null; end if;
 -- A late failure never overrides a finished scan, and only a stored success counts as one.
 if receipt.scan_status <> (case when p_succeeded then 'SUCCEEDED' else 'RUNNING' end) then return null; end if;
 -- The stale-scan cleanup must not close a scan Azure has since accepted.
 if p_unsent_only and receipt.operation_url is not null then return null; end if;
 if not p_succeeded then
   usage := receipt.scan_usage;
   if p_refund_user is not null then
     month_key := to_char(p_started_at at time zone 'UTC','YYYY-MM');
     day_key := p_refund_user::text||':'||to_char(p_started_at at time zone 'America/Toronto','YYYY-MM-DD');
     refund_key := 'refund:'||day_key;
     -- Both counters belong to this attempt, and the person is under the daily refund cap.
     refund := coalesce((usage->>month_key)::integer,0) > 0 and coalesce((usage->>day_key)::integer,0) > 0
       and (select coalesce(sum((r.scan_usage->>refund_key)::integer),0) from public.purchase_receipts r) < 10;
     if refund then
       usage := jsonb_set(jsonb_set(jsonb_set(usage, array[month_key], to_jsonb((usage->>month_key)::integer-1)), array[day_key], to_jsonb((usage->>day_key)::integer-1)),
         array[refund_key], to_jsonb(coalesce((usage->>refund_key)::integer,0)+1));
     end if;
   end if;
   update public.purchase_receipts set scan_status='FAILED', operation_url=null, scan_usage=usage where id=receipt.id;
 end if;
 insert into public.receipt_scan_outcomes(business_id, receipt_id, started_at, succeeded, reason, refunded)
 values (p_business_id, p_receipt_id, p_started_at, p_succeeded, case when p_succeeded then null else coalesce(p_reason,'unknown') end, refund)
 on conflict (receipt_id, started_at) do nothing;
 return case when refund then 'refunded' else 'recorded' end;
end; $$;
revoke all on function public.finish_receipt_scan(uuid,uuid,timestamptz,boolean,text,uuid,boolean) from public, anon, authenticated;
grant execute on function public.finish_receipt_scan(uuid,uuid,timestamptz,boolean,text,uuid,boolean) to service_role;

create function public.platform_scan_report() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare month_start timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
begin
 if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode='42501'; end if;
 return jsonb_build_object(
  'recent', (select coalesce(jsonb_agg(jsonb_build_object('at',o.started_at,'succeeded',o.succeeded,'reason',o.reason) order by o.started_at desc, o.id), '[]'::jsonb)
             from (select * from public.receipt_scan_outcomes order by started_at desc, id limit 20) o),
  'last_success_at', (select max(started_at) from public.receipt_scan_outcomes where succeeded),
  'businesses', (select coalesce(jsonb_agg(jsonb_build_object(
      'business_id', s.business_id, 'succeeded', s.succeeded, 'failed', s.failed, 'refunded', s.refunded,
      'last_failure_at', f.started_at, 'last_failure_reason', f.reason,
      -- Azure problems in the last 7 days since scanning last worked; unreadable files mean it worked.
      'problems_in_row', (select count(*) from public.receipt_scan_outcomes o where o.business_id=s.business_id and not o.succeeded
                           and o.reason not in ('file_rejected','interrupted','unknown') and o.started_at > now() - interval '7 days'
                           and (s.last_worked_at is null or o.started_at > s.last_worked_at)))), '[]'::jsonb)
    from (select business_id,
            count(*) filter (where succeeded and started_at >= month_start) succeeded,
            count(*) filter (where not succeeded and started_at >= month_start) failed,
            count(*) filter (where refunded and started_at >= month_start) refunded,
            max(started_at) filter (where succeeded or reason='file_rejected') last_worked_at
          from public.receipt_scan_outcomes group by business_id) s
    left join lateral (select started_at, reason from public.receipt_scan_outcomes o where o.business_id=s.business_id and not o.succeeded order by started_at desc, id limit 1) f on true));
end; $$;
revoke all on function public.platform_scan_report() from public, anon;
grant execute on function public.platform_scan_report() to authenticated;

notify pgrst,'reload schema';
commit;
