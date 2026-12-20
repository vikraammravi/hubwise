-- Run only inside a rolled-back transaction after 202612020001_ai_scan_charges.sql.
do $$
declare
  actor uuid; outsider uuid; aaha uuid; fixture uuid; manager uuid; branch uuid; other_branch uuid; branch_receipt uuid; hub_receipt uuid; hub_admin uuid; branch_name text;
  month_key text := to_char(now() at time zone 'UTC','YYYY-MM'); started timestamptz; billing jsonb; entry jsonb; blocked boolean;
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id=a.user_id where a.is_active and p.status::text='active' limit 1;
  select id into strict outsider from public.profiles where status::text='active'
    and not exists(select 1 from public.platform_administrators a where a.user_id=profiles.id and a.is_active) limit 1;
  select id into strict aaha from public.businesses where slug in ('aaha','ahaa');
  select m.user_id, m.location_id into strict manager, branch from public.business_memberships m join public.profiles p on p.id=m.user_id
    where m.business_id=aaha and m.role::text='BRANCH_MANAGER' and m.status::text='active' and p.status::text='active' and m.location_id is not null limit 1;
  select m.user_id into strict hub_admin from public.business_memberships m join public.profiles p on p.id=m.user_id
    where m.business_id=aaha and m.role::text='CENTRAL_ADMIN' and m.status::text='active' and p.status::text='active' limit 1;
  select id into strict other_branch from public.locations where business_id=aaha and not is_central and id<>branch limit 1;
  select name into strict branch_name from public.locations where id=branch;
  select id into strict branch_receipt from public.purchase_receipts where business_id=aaha and deleted_at is null order by created_at limit 1;
  select id into strict hub_receipt from public.purchase_receipts where business_id=aaha and deleted_at is null and id<>branch_receipt order by created_at limit 1;

  if has_function_privilege('anon','public.platform_ai_billing()','EXECUTE')
     or has_function_privilege('anon','public.platform_set_business_ai_scan(uuid,boolean,integer,integer)','EXECUTE')
     or has_function_privilege('authenticated','public.reserve_receipt_scan_for_business(uuid,uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.finish_receipt_scan(uuid,uuid,timestamptz,boolean,text,uuid,boolean)','EXECUTE')
     or has_function_privilege('authenticated','public.business_ai_scan_price(jsonb)','EXECUTE') then raise exception 'Billing functions are exposed'; end if;
  if public.business_ai_scan_price('{}') is distinct from 3 or public.business_ai_scan_price('{"ai_scan":{"price_cents":"free"}}') is distinct from 3
     or public.business_ai_scan_price('{"ai_scan":{"price_cents":1001}}') is distinct from 3 or public.business_ai_scan_price('{"ai_scan":{"price_cents":0}}') is distinct from 0 or public.business_ai_scan_price('{"ai_scan":{"price_cents":10}}') <> 10 then raise exception 'Price parsing is wrong'; end if;

  -- The hub and every branch share the business's limit.
  update public.purchase_receipts set scan_usage='{}'::jsonb, scan_status='NOT_SCANNED', scan_started_at=null;
  update public.businesses set settings=jsonb_set(settings,'{ai_scan}','{"enabled":true,"monthly_limit":5,"price_cents":10}') where id=aaha;
  update public.purchase_receipts set location_id=branch, scan_usage=jsonb_build_object(month_key,2) where id=branch_receipt;
  update public.purchase_receipts set location_id=null, scan_usage=jsonb_build_object(month_key,3) where id=hub_receipt;
  if public.reserve_receipt_scan_for_business(aaha,branch_receipt,manager) then raise exception 'A branch went over the business limit'; end if;
  update public.purchase_receipts set scan_usage=jsonb_build_object(month_key,2) where id=hub_receipt;
  if not public.reserve_receipt_scan_for_business(aaha,branch_receipt,manager) then raise exception 'The last scan of the limit was refused'; end if;
  -- The platform ceiling stops everyone: the 1000th scan works, the next does not.
  update public.businesses set settings=jsonb_set(settings,'{ai_scan,monthly_limit}','5000') where id=aaha;
  update public.purchase_receipts set scan_started_at=now()-interval '1 day', scan_status='FAILED', scan_usage=jsonb_build_object(month_key,1) where id=branch_receipt;
  update public.purchase_receipts set scan_usage=jsonb_build_object(month_key,998) where id=hub_receipt;
  if not public.reserve_receipt_scan_for_business(aaha,branch_receipt,manager) then raise exception 'The ceiling stopped the 1000th scan'; end if;
  update public.purchase_receipts set scan_started_at=now()-interval '1 day', scan_status='FAILED', scan_usage=jsonb_build_object(month_key,2) where id=branch_receipt;
  if public.reserve_receipt_scan_for_business(aaha,branch_receipt,manager) then raise exception 'The platform ceiling was ignored'; end if;
  update public.purchase_receipts set scan_usage=jsonb_build_object(month_key,1) where id=branch_receipt;

  -- Charges: successful scans only, at the price of their day.
  delete from public.receipt_scan_outcomes where business_id=aaha;
  started := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' + interval '1 second';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started where id=branch_receipt;
  update public.purchase_receipts set scan_status='SUCCEEDED' where id=branch_receipt;
  -- Charged with the stored result, even if the app never reports it.
  if (select price_cents from public.receipt_scan_outcomes where receipt_id=branch_receipt and started_at=started and succeeded) is distinct from 10 then raise exception 'Success was not charged'; end if;
  update public.businesses set settings=jsonb_set(settings,'{ai_scan,price_cents}','25') where id=aaha;
  started := started + interval '1 second';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started where id=branch_receipt;
  update public.purchase_receipts set scan_status='SUCCEEDED' where id=branch_receipt;
  -- The app's own report, and editing the receipt, never charge twice or reprice.
  if public.finish_receipt_scan(aaha,branch_receipt,started,true) is distinct from 'recorded' then raise exception 'Success was not reported'; end if;
  update public.purchase_receipts set scan_status='SUCCEEDED', deleted_at=now() where id=branch_receipt;
  update public.purchase_receipts set deleted_at=null where id=branch_receipt;
  if (select count(*) from public.receipt_scan_outcomes where receipt_id=branch_receipt and succeeded) <> 2 then raise exception 'A scan was charged twice'; end if;
  started := started + interval '1 second';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started where id=branch_receipt;
  perform public.finish_receipt_scan(aaha,branch_receipt,started,false,'file_rejected');
  update public.businesses set settings=settings #- '{ai_scan,price_cents}' where id=aaha;
  started := started + interval '1 second';
  update public.purchase_receipts set scan_status='RUNNING', scan_started_at=started where id=branch_receipt;
  update public.purchase_receipts set scan_status='SUCCEEDED' where id=branch_receipt;
  -- A scan from before prices existed.
  insert into public.receipt_scan_outcomes(business_id,receipt_id,started_at,succeeded) values (aaha,branch_receipt,started + interval '1 second',true);
  -- Last month's scan belongs to last month.
  started := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' - interval '1 second';
  insert into public.receipt_scan_outcomes(business_id,receipt_id,started_at,succeeded,price_cents) values (aaha,branch_receipt,started,true,40);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  billing := public.platform_ai_billing();
  select value into entry from jsonb_array_elements(billing) where value->>'business_id'=aaha::text;
  if jsonb_array_length(entry->'months') <> 6 or entry->'months'->5 is distinct from jsonb_build_object('month',month_key,'scans',4,'unpriced',1,'charge_cents',38)
     or (entry->'months'->4->>'charge_cents')::int is distinct from 40 then raise exception 'Charges are wrong: %', entry->'months'; end if;
  if (entry->'branches'->0->>'hub')::boolean is not true or (select (value->>'used')::int from jsonb_array_elements(entry->'branches') where value->>'name'=branch_name) is distinct from 1 then
    raise exception 'Branch use is wrong: %', entry->'branches';
  end if;
  if billing::text ~* '(email|phone|address|file_name|file_path|details|vendor|user_id)' then raise exception 'Billing exposes record details'; end if;

  fixture := (public.platform_create_business('Billing fixture','billing-'||replace(gen_random_uuid()::text,'-',''))->>'id')::uuid;
  if public.platform_set_business_ai_scan(fixture,true,50,10) <> '{"enabled":true,"monthly_limit":50,"price_cents":10}'::jsonb then raise exception 'Setting not returned'; end if;
  -- The earlier form keeps the price.
  if public.platform_set_business_ai_scan(fixture,true,60) <> '{"enabled":true,"monthly_limit":60,"price_cents":10}'::jsonb then raise exception 'Price was lost'; end if;
  perform public.platform_set_business_ai_scan(fixture,true,100,3);
  if (select settings ? 'ai_scan' from public.businesses where id=fixture) then raise exception 'Default setting was stored'; end if;
  foreach entry in array array['-1'::jsonb,'1001'::jsonb,'null'::jsonb] loop
    blocked := false;
    begin perform public.platform_set_business_ai_scan(fixture,true,50,(entry#>>'{}')::integer); exception when sqlstate '22023' then blocked := true; end;
    if not blocked then raise exception 'Invalid price accepted: %', entry; end if;
  end loop;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  blocked := false;
  begin perform public.platform_ai_billing(); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Non-platform user read billing'; end if;
  blocked := false;
  begin perform public.platform_set_business_ai_scan(aaha,true,50,10); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Non-platform user set a price'; end if;
end $$;
