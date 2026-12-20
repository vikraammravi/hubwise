-- Run only inside a rolled-back transaction after 202612110001_email_review_fixes.sql.
do $$
declare
  business uuid; admin_id uuid; invoice uuid; outcome jsonb; blocked boolean; day_start timestamptz := now() - interval '1 hour';
  hash text := encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex');
  ip text := encode(sha256(convert_to('ip' || gen_random_uuid()::text, 'UTF8')), 'hex');
  other uuid; used integer; passwords integer; scoped integer;
begin
  -- 1. Neither Aaha's slug nor its address can be taken by a new business.
  blocked := false;
  begin insert into public.businesses(name, slug) values ('Copy', 'aaha'); exception when sqlstate '22023' or unique_violation then blocked := true; end;
  if not blocked then raise exception 'The aaha slug is not reserved'; end if;
  blocked := false;
  begin insert into public.businesses(name, slug) values ('Copy', 'aaha'); exception when sqlstate '22023' or unique_violation then blocked := true; end;
  if not blocked then raise exception 'The aaha address is not reserved'; end if;
  -- Renaming Aaha's other fields still works (the guard only checks a changed slug).
  update public.businesses set name = name where slug in ('aaha','ahaa');

  -- 2. Sending an invoice that was already sent reports that this call published nothing.
  select id into business from public.businesses where slug in ('aaha','ahaa');
  other := business;
  select user_id into admin_id from public.business_memberships where business_id = business and role::text = 'CENTRAL_ADMIN' and status::text = 'active' limit 1;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform set_config('request.headers', jsonb_build_object('x-business-id', business)::text, true);
  -- An unsent invoice: the first send publishes it (when its orders allow sending), a second send does not.
  select id into invoice from public.weekly_invoices where business_id = business and sent_revision is distinct from revision limit 1;
  if invoice is not null then
    execute 'set local role authenticated';
    begin
      outcome := public.send_weekly_invoice_reporting(invoice);
      if (outcome->>'published')::boolean is distinct from true then raise exception 'First send not reported as published: %', outcome; end if;
    exception when raise_exception then
      if sqlerrm not like 'Resolve pending%' then raise; end if;
      raise notice 'This invoice cannot be sent yet; marking it sent to check the resend';
      outcome := null;
    end;
    execute 'reset role';
    if outcome is null then update public.weekly_invoices set sent_revision = revision, sent_at = now() where id = invoice; end if;
    execute 'set local role authenticated';
    outcome := public.send_weekly_invoice_reporting(invoice);
    execute 'reset role';
    if (outcome->>'published')::boolean is distinct from false or outcome->>'sent_at' is null then raise exception 'Resend reported as published: %', outcome; end if;
  else
    raise notice 'No Aaha invoice on this database: skipped the send checks';
  end if;
  if pg_get_userbyid((select proowner from pg_proc where oid = 'public.send_weekly_invoice_reporting(uuid)'::regprocedure)) <> 'aaha_operations' then
    raise exception 'Invoice send is not owned like send_weekly_invoice';
  end if;
  execute 'set local role anon';
  blocked := false;
  begin perform public.send_weekly_invoice_reporting(gen_random_uuid()); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Anonymous callers can send invoices'; end if;
  execute 'reset role';

  -- 3. Daily shares, counted from today's rows so the test fits any database.
  select count(*), count(*) filter (where kind in ('password_reset','password_changed')),
         count(*) filter (where kind in ('password_reset','password_changed') and business_id is not distinct from other)
    into used, passwords, scoped from public.email_log where status in ('sending','sent') and created_at >= day_start;
  execute 'set local role service_role';
  -- With 5 emails left today, all of them the password share, an invoice is refused...
  if public.reserve_email('invoice_sent', null, hash, 'resend', day_start, used + 5, passwords + 5, 1000) is not null then raise exception 'Invoice used the password share'; end if;
  -- ...while a password email still goes, up to its business's own share.
  if public.reserve_email('password_reset', other, hash, 'resend', day_start, used + 5, passwords + 5, scoped + 1) is null then raise exception 'Password email refused within its share'; end if;
  if public.reserve_email('password_reset', other, hash, 'resend', day_start, used + 6, passwords + 6, scoped + 1) is not null then raise exception 'Business password share not enforced'; end if;
  -- One business using its share does not stop the console's (or another business's) password emails.
  if public.reserve_email('password_reset', null, hash, 'resend', day_start, used + 6, passwords + 6, 1000) is null then raise exception 'One business stopped the console''s password emails'; end if;
  blocked := false;
  begin perform public.reserve_email('test', null, hash, 'resend', day_start, 1, 2, 1); exception when sqlstate '22023' then blocked := true; end;
  if not blocked then raise exception 'Password share above the daily cap accepted'; end if;

  -- The running app's 7-argument call still works until the new code is live, under the same shares.
  if public.reserve_email('invoice_sent', null, hash, 'resend', day_start, used + 5, passwords + 5) is not null then raise exception 'Old call let an invoice use the password share'; end if;
  if public.reserve_email('password_reset', null, hash, 'resend', day_start, used + 10, passwords + 10) is null then raise exception 'Old call refused a password email'; end if;

  -- 4. Requests per network address, before any account lookup.
  for i in 1..3 loop
    if not public.note_password_reset_request(ip, 3) then raise exception 'Request % refused', i; end if;
  end loop;
  if public.note_password_reset_request(ip, 3) then raise exception 'Per-address request limit not enforced'; end if;
  if not public.note_password_reset_request(hash, 3) then raise exception 'Another address was limited'; end if;
  update public.password_reset_requests set created_at = now() - interval '2 hours' where request_hash = ip;
  if not public.note_password_reset_request(ip, 3) then raise exception 'Old requests still counted'; end if;
  if (select count(*) from public.password_reset_requests where request_hash = ip) <> 1 then raise exception 'Old requests not removed'; end if;
  execute 'reset role';

  -- Only the server may call these.
  execute 'set local role authenticated';
  blocked := false;
  begin perform public.note_password_reset_request(ip, 3); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Members can record reset requests'; end if;
  blocked := false;
  begin perform public.reserve_email('test', null, hash, 'resend', day_start, 10, 1, 1); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Members can reserve emails'; end if;
  blocked := false;
  begin perform count(*) from public.password_reset_requests; exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'Members can read reset requests'; end if;
  execute 'reset role';
end $$;
