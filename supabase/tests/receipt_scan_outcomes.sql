-- Run only inside a rolled-back transaction after 202612010001_receipt_scan_outcomes.sql.
do $$
declare
  actor uuid; outsider uuid; aaha uuid; staff uuid; receipt uuid; started timestamptz; report jsonb; entry jsonb; blocked boolean; before_usage jsonb;
  month_key text; day_key text;
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id=a.user_id where a.is_active and p.status::text='active' limit 1;
  select id into strict outsider from public.profiles where status::text='active'
    and not exists(select 1 from public.platform_administrators a where a.user_id=profiles.id and a.is_active) limit 1;
  select id into strict aaha from public.businesses where slug in ('aaha','ahaa');
  select user_id into strict staff from public.business_memberships where business_id=aaha and role::text='CENTRAL_ADMIN' limit 1;
  select id into strict receipt from public.purchase_receipts where business_id=aaha and deleted_at is null limit 1;

  if has_function_privilege('authenticated','public.finish_receipt_scan(uuid,uuid,timestamptz,boolean,text,uuid,boolean)','EXECUTE')
     or has_function_privilege('anon','public.platform_scan_report()','EXECUTE')
     or has_table_privilege('authenticated','public.receipt_scan_outcomes','SELECT')
     or has_table_privilege('anon','public.receipt_scan_outcomes','SELECT') then
    raise exception 'Scan outcomes are exposed';
  end if;
  -- Every finished scan from before the change was backfilled once.
  if exists (select 1 from public.purchase_receipts r where r.scan_started_at is not null and r.scan_status in ('SUCCEEDED','FAILED')
     and not exists (select 1 from public.receipt_scan_outcomes o where o.receipt_id=r.id and o.started_at=r.scan_started_at)) then raise exception 'Backfill is incomplete'; end if;

  -- A refused attempt: failed, recorded once, allowance given back once.
  started := now() + interval '1 hour';
  month_key := to_char(started at time zone 'UTC','YYYY-MM');
  day_key := staff::text||':'||to_char(started at time zone 'America/Toronto','YYYY-MM-DD');
  before_usage := jsonb_build_object(month_key, 3, day_key, 2);
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started, operation_url=null, scan_usage=before_usage where id=receipt;
  if public.finish_receipt_scan(aaha, receipt, started, false, 'key_rejected', staff) is distinct from 'refunded' then raise exception 'Failure was not recorded'; end if;
  if (select scan_status from public.purchase_receipts where id=receipt) <> 'FAILED' then raise exception 'Receipt was not marked failed'; end if;
  if (select scan_usage from public.purchase_receipts where id=receipt) <> jsonb_build_object(month_key, 2, day_key, 1, 'refund:'||day_key, 1) then raise exception 'Allowance was not given back'; end if;
  if not (select refunded from public.receipt_scan_outcomes where receipt_id=receipt and started_at=started) then raise exception 'Refund was not recorded'; end if;
  if public.finish_receipt_scan(aaha, receipt, started, false, 'key_rejected', staff) is not null then raise exception 'An attempt was closed twice'; end if;
  if (select scan_usage from public.purchase_receipts where id=receipt) <> jsonb_build_object(month_key, 2, day_key, 1, 'refund:'||day_key, 1) then raise exception 'Allowance was given back twice'; end if;

  -- A failure without a refund keeps the allowance used; another business or start time changes nothing.
  started := now() + interval '2 hours';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started, operation_url='x', scan_usage=before_usage where id=receipt;
  if public.finish_receipt_scan(gen_random_uuid(), receipt, started, false, 'file_rejected', null) is not null then raise exception 'Another business closed the attempt'; end if;
  if public.finish_receipt_scan(aaha, receipt, started - interval '1 second', false, 'file_rejected', null) is not null then raise exception 'A stale attempt was closed'; end if;
  if public.finish_receipt_scan(aaha, receipt, started, true) is not null then raise exception 'A running scan was recorded as a success'; end if;
  if public.finish_receipt_scan(aaha, receipt, started, false, 'interrupted', null, true) is not null then raise exception 'Cleanup closed a scan Azure accepted'; end if;
  if public.finish_receipt_scan(aaha, receipt, started, false, 'file_rejected', null) is distinct from 'recorded' then raise exception 'Failure was not recorded'; end if;
  if (select scan_usage from public.purchase_receipts where id=receipt) <> before_usage then raise exception 'Used allowance was given back'; end if;

  -- Nothing goes below zero when the user's counter is missing.
  started := now() + interval '3 hours';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started, scan_usage='{}'::jsonb where id=receipt;
  perform public.finish_receipt_scan(aaha, receipt, started, false, 'access_blocked', staff);
  if (select scan_usage from public.purchase_receipts where id=receipt) <> '{}'::jsonb then raise exception 'Missing counters were changed'; end if;

  -- A stored success is recorded, and a late failure cannot override it.
  started := now() + interval '4 hours';
  update public.purchase_receipts set scan_status='SUCCEEDED', scan_started_at=started where id=receipt;
  if public.finish_receipt_scan(aaha, receipt, started, false, 'service_error', null) is not null then raise exception 'A late failure overrode a success'; end if;
  if public.finish_receipt_scan(aaha, receipt, started, true) is distinct from 'recorded' then raise exception 'Success was not recorded'; end if;

  -- The daily refund cap holds: the failure is recorded but the allowance stays used.
  started := now() + interval '4 hours 30 minutes';
  day_key := staff::text||':'||to_char(started at time zone 'America/Toronto','YYYY-MM-DD');
  before_usage := jsonb_build_object(to_char(started at time zone 'UTC','YYYY-MM'), 3, day_key, 2, 'refund:'||day_key, 10);
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started, operation_url=null, scan_usage=before_usage where id=receipt;
  if public.finish_receipt_scan(aaha, receipt, started, false, 'file_rejected', staff) is distinct from 'recorded' then raise exception 'Refund cap was ignored'; end if;
  if (select scan_usage from public.purchase_receipts where id=receipt) <> before_usage then raise exception 'Capped refund changed the counters'; end if;

  -- Two later failures show up in the report as a streak after that success.
  started := now() + interval '5 hours';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started, scan_usage=before_usage where id=receipt;
  perform public.finish_receipt_scan(aaha, receipt, started, false, 'key_rejected', staff);
  started := now() + interval '6 hours';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started where id=receipt;
  perform public.finish_receipt_scan(aaha, receipt, started, false, 'key_rejected', staff);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  report := public.platform_scan_report();
  if report->'recent'->0->>'reason' <> 'key_rejected' or report->'recent'->1->>'reason' <> 'key_rejected' or report->'recent'->2->>'reason' <> 'file_rejected' then
    raise exception 'Recent outcomes are wrong: %', report->'recent';
  end if;
  if jsonb_array_length(report->'recent') > 20 then raise exception 'Too many recent outcomes'; end if;
  select value into entry from jsonb_array_elements(report->'businesses') where value->>'business_id'=aaha::text;
  if (entry->>'problems_in_row')::int <> 2 or entry->>'last_failure_reason' <> 'key_rejected' then raise exception 'Business streak is wrong: %', entry; end if;
  if report::text ~* '(receipt_id|file_name|file_path|email|user|amount|details)' then raise exception 'Report exposes record details'; end if;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  blocked := false;
  begin perform public.platform_scan_report(); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Non-platform user read the scan report'; end if;
end $$;
