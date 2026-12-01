-- AI scan charges per business.
--
-- 1. The monthly limit stays per business (settings.ai_scan.monthly_limit, 100 by default, shared by the
--    hub and all branches). The platform-wide safety ceiling rises from 100 to 1000 scans a month, because
--    several businesses with 100 each could never be reached under it. It is the hard cap on Azure cost.
-- 2. settings.ai_scan.price_cents is what the business is charged for one successful scan, in cents
--    (0-1000). Absent means 3: the Azure price of a two-page scan (CA$14.04 per 1,000 pages), rounded up.
--    Each successful scan keeps the price it was charged at, so a new price never changes an old charge.
--    Scans from before this change have no price and are never charged.
-- 3. platform_ai_billing(): per business, charges for the last 6 months (UTC) and this month's scans by
--    branch. Platform administrators only. Failed and refused scans are never charged.
-- Release order: after 202612010001, before the app code. The earlier app keeps working.
begin;

create function public.business_ai_scan_price(p_settings jsonb) returns integer
language sql immutable set search_path='' as $$
 select case when coalesce(p_settings->'ai_scan'->>'price_cents','') ~ '^([0-9]{1,3}|1000)$'
             then (p_settings->'ai_scan'->>'price_cents')::integer else 3 end
$$;
revoke all on function public.business_ai_scan_price(jsonb) from public, anon, authenticated;

alter table public.receipt_scan_outcomes add column price_cents integer
  check (price_cents is null or (succeeded and price_cents between 0 and 1000));

create or replace function public.reserve_receipt_scan_for_business(p_business_id uuid, p_receipt_id uuid, p_user_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare month_key text:=to_char(now() at time zone 'UTC','YYYY-MM');
 user_day_key text:=p_user_id::text||':'||to_char(now() at time zone 'America/Toronto','YYYY-MM-DD');
 member_role text; branch uuid; business_settings jsonb;
begin
 perform pg_advisory_xact_lock(730030003);
 select m.role::text,m.location_id,b.settings into member_role,branch,business_settings from public.business_memberships m
 join public.businesses b on b.id=m.business_id join public.profiles p on p.id=m.user_id
 where m.business_id=p_business_id and m.user_id=p_user_id and m.status::text='active' and p.status::text='active'
 and b.status='active' and b.isolation_ready;
 if member_role is null or member_role not in ('CENTRAL_ADMIN','BRANCH_MANAGER') then return false; end if;
 if not public.business_ai_scan_enabled(business_settings) then return false; end if;
 if not exists(select 1 from public.purchase_receipts r where r.id=p_receipt_id and r.business_id=p_business_id and r.deleted_at is null
 and ((member_role='CENTRAL_ADMIN' and r.location_id is null) or (member_role='BRANCH_MANAGER' and branch is not null and r.location_id=branch))) then return false; end if;
 -- The business's own monthly limit, then a platform-wide safety ceiling; both include archived receipts.
 if (select coalesce(sum((scan_usage->>month_key)::integer),0) from public.purchase_receipts where business_id=p_business_id)>=public.business_ai_scan_limit(business_settings)
 or (select coalesce(sum((scan_usage->>month_key)::integer),0) from public.purchase_receipts)>=1000
 or (select coalesce(sum((scan_usage->>user_day_key)::integer),0) from public.purchase_receipts)>=10
 or exists(select 1 from public.purchase_receipts where scan_started_at>now()-interval '5 seconds')
 or exists(select 1 from public.purchase_receipts where id=p_receipt_id and scan_status='RUNNING' and scan_started_at>now()-interval '1 hour') then return false; end if;
 update public.purchase_receipts set
 scan_usage=jsonb_set(jsonb_set(scan_usage,array[month_key],to_jsonb(coalesce((scan_usage->>month_key)::integer,0)+1)),array[user_day_key],to_jsonb(coalesce((scan_usage->>user_day_key)::integer,0)+1)),
 scan_status='RUNNING',scan_started_at=now(),operation_url=null where id=p_receipt_id and business_id=p_business_id and deleted_at is null;
 return found;
end; $$;

-- The charge is recorded in the same transaction that stores a successful result, so a success can
-- never be left uncharged. finish_receipt_scan's later insert is then a no-op.
create function public.record_scan_charge() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.receipt_scan_outcomes(business_id, receipt_id, started_at, succeeded, price_cents)
 values (new.business_id, new.id, new.scan_started_at, true, (select public.business_ai_scan_price(settings) from public.businesses where id=new.business_id))
 on conflict (receipt_id, started_at) do nothing;
 return null;
end; $$;
revoke all on function public.record_scan_charge() from public, anon, authenticated;
create trigger record_scan_charge after update of scan_status on public.purchase_receipts
 for each row when (new.scan_status='SUCCEEDED' and old.scan_status is distinct from new.scan_status and new.scan_started_at is not null and new.business_id is not null)
 execute function public.record_scan_charge();

create function public.platform_set_business_ai_scan(p_business_id uuid, p_enabled boolean, p_monthly_limit integer, p_price_cents integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare setting jsonb;
begin
 if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode='42501'; end if;
 if p_enabled is null or p_monthly_limit is null or p_monthly_limit < 0 or p_monthly_limit > 10000
    or p_price_cents is null or p_price_cents < 0 or p_price_cents > 1000 then
   raise exception 'Check the scan limit and price' using errcode='22023';
 end if;
 setting := jsonb_build_object('enabled',p_enabled,'monthly_limit',p_monthly_limit,'price_cents',p_price_cents);
 -- The default (on, 100 scans, the Azure price) is stored as no setting.
 update public.businesses set settings = case when p_enabled and p_monthly_limit = 100 and p_price_cents = 3 then coalesce(settings,'{}'::jsonb) - 'ai_scan'
                                         else jsonb_set(coalesce(settings,'{}'::jsonb),'{ai_scan}',setting,true) end,
        updated_at=clock_timestamp()
  where id=p_business_id;
 if not found then raise exception 'Business was not found' using errcode='P0002'; end if;
 return setting;
end; $$;
revoke all on function public.platform_set_business_ai_scan(uuid,boolean,integer,integer) from public, anon;
grant execute on function public.platform_set_business_ai_scan(uuid,boolean,integer,integer) to authenticated;

-- The earlier three-value form keeps working and keeps the price.
create or replace function public.platform_set_business_ai_scan(p_business_id uuid, p_enabled boolean, p_monthly_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 return public.platform_set_business_ai_scan(p_business_id, p_enabled, p_monthly_limit,
   coalesce((select public.business_ai_scan_price(settings) from public.businesses where id=p_business_id), 3));
end; $$;

create function public.platform_ai_billing() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 month_key text := to_char(now() at time zone 'UTC','YYYY-MM');
 months text[] := array(select to_char(date_trunc('month', now() at time zone 'UTC') - make_interval(months => g),'YYYY-MM') from generate_series(5,0,-1) g);
begin
 if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object(
   'business_id', b.id,
   'price_cents', public.business_ai_scan_price(b.settings),
   'months', (select jsonb_agg(jsonb_build_object('month',m,
        'scans',(select count(*) from public.receipt_scan_outcomes o where o.business_id=b.id and o.succeeded and to_char(o.started_at at time zone 'UTC','YYYY-MM')=m),
        'unpriced',(select count(*) from public.receipt_scan_outcomes o where o.business_id=b.id and o.succeeded and o.price_cents is null and to_char(o.started_at at time zone 'UTC','YYYY-MM')=m),
        'charge_cents',(select coalesce(sum(o.price_cents),0) from public.receipt_scan_outcomes o where o.business_id=b.id and o.succeeded and to_char(o.started_at at time zone 'UTC','YYYY-MM')=m)) order by m)
      from unnest(months) m),
   'branches', (select jsonb_agg(jsonb_build_object('name',place.name,'hub',place.id is null,
        'used',(select coalesce(sum((r.scan_usage->>month_key)::integer),0) from public.purchase_receipts r where r.business_id=b.id and r.location_id is not distinct from place.id)) order by place.id is not null, place.name)
      from (select null::uuid id, 'Hub'::text name union all select l.id, l.name from public.locations l where l.business_id=b.id
              and (l.is_central is not true or exists(select 1 from public.purchase_receipts r where r.location_id=l.id and r.scan_usage ? month_key))) place)
 ) order by b.name), '[]'::jsonb) from public.businesses b);
end; $$;
revoke all on function public.platform_ai_billing() from public, anon;
grant execute on function public.platform_ai_billing() to authenticated;

notify pgrst,'reload schema';
commit;
