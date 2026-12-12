-- Run only inside a rolled-back transaction after 202612040003_email_senders.sql.
do $$
declare actor uuid; member uuid; business uuid; other uuid; result jsonb; blocked boolean; summary jsonb;
begin
  select a.user_id into strict actor from public.platform_administrators a join public.profiles p on p.id = a.user_id
    where a.is_active and p.status::text = 'active' limit 1;
  select m.user_id, m.business_id into strict member, business from public.business_memberships m where m.status::text = 'active'
    and not exists (select 1 from public.platform_administrators a where a.user_id = m.user_id and a.is_active) limit 1;
  select id into other from public.businesses where id <> business limit 1;
  delete from public.email_senders;

  -- Signed-in people (administrators included) cannot call them: the status must come from the server.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', actor::text, true);
  blocked := false;
  begin perform public.platform_save_email_sender(actor, null, 'example.com', 'd1', 'verified', 'no-reply@example.com'); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A signed-in caller set the sender directly'; end if;
  blocked := false;
  begin perform public.platform_remove_email_sender(actor, null); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A signed-in caller removed a domain directly'; end if;
  execute 'reset role';

  execute 'set local role service_role';
  blocked := false;
  begin perform public.platform_save_email_sender(member, null, 'example.com', 'd1', 'pending', null, false, true); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A non-administrator was accepted as actor'; end if;
  -- A status check alone never creates a row.
  if public.platform_save_email_sender(actor, null, 'example.com', 'd1', 'pending', null, true) is not null or exists (select 1 from public.email_senders) then
    raise exception 'A status check created a domain';
  end if;
  result := public.platform_save_email_sender(actor, null, 'Example.COM', 'd1', 'pending', null, false, true);
  if result->>'domain' <> 'example.com' then raise exception 'Domain not stored: %', result; end if;
  blocked := false;
  begin perform public.platform_save_email_sender(actor, null, 'example.com', 'd1', 'pending', 'no-reply@example.com'); exception when sqlstate '22023' then blocked := true; end;
  if not blocked then raise exception 'A sender was set before verification'; end if;
  result := public.platform_save_email_sender(actor, null, 'example.com', 'd1', 'verified', 'No-Reply@example.com');
  if result->>'sender_address' <> 'no-reply@example.com' then raise exception 'Sender not stored: %', result; end if;
  result := public.platform_save_email_sender(actor, null, 'example.com', 'd1', 'pending', null, true);
  if result->>'sender_address' is null then raise exception 'Status check dropped the sender'; end if;
  -- Another domain needs the current one removed first.
  blocked := false;
  begin perform public.platform_save_email_sender(actor, null, 'other.example', 'd2', 'pending', null); exception when sqlstate '55000' then blocked := true; end;
  if not blocked then raise exception 'The domain was replaced without removing it'; end if;
  blocked := false;
  begin perform public.platform_save_email_sender(actor, null, 'example.com', 'd1', 'verified', 'no-reply@other.example'); exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'A sender at another domain was accepted'; end if;

  -- A business has its own domain; the same domain cannot belong to two owners.
  result := public.platform_save_email_sender(actor, business, 'shop.example', 'd3', 'verified', 'invoices@shop.example', false, true, false);
  if result->>'sender_address' <> 'invoices@shop.example' then raise exception 'Business sender not stored: %', result; end if;
  if other is not null then
    blocked := false;
    begin perform public.platform_save_email_sender(actor, other, 'shop.example', 'd3', 'pending', null, false, true); exception when unique_violation then blocked := true; end;
    if not blocked then raise exception 'One domain was given to two businesses'; end if;
  end if;
  if (select count(*) from public.email_senders) <> 2 then raise exception 'Expected the Hubwise and business rows'; end if;

  -- Removing affects only that owner.
  result := public.platform_remove_email_sender(actor, business);
  if result->>'domain' <> 'shop.example' or (result->>'created_here')::boolean then raise exception 'Business domain not removed, or adopted flag lost: %', result; end if;
  if not exists (select 1 from public.email_senders where business_id is null) then raise exception 'Removing a business domain removed the Hubwise one'; end if;
  if public.platform_remove_email_sender(actor, business) is not null then raise exception 'Removing twice returned a row'; end if;
  perform public.platform_remove_email_sender(actor, null);
  if exists (select 1 from public.email_senders) then raise exception 'Hubwise domain not removed'; end if;

  -- Reply-to: server only, validated, audited; empty clears it.
  if public.platform_set_email_reply_to(actor, ' Owner@Example.com ') <> 'owner@example.com' then raise exception 'Reply-to not stored'; end if;
  blocked := false;
  begin perform public.platform_set_email_reply_to(actor, 'not an address'); exception when check_violation then blocked := true; end;
  if not blocked then raise exception 'An invalid reply-to was accepted'; end if;
  if public.platform_set_email_reply_to(actor, '') is not null then raise exception 'Reply-to not cleared'; end if;
  blocked := false;
  begin perform public.platform_set_email_reply_to(member, 'x@example.com'); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'A non-administrator set the reply-to'; end if;

  insert into public.email_log(kind, business_id, recipient_hash, provider, status, reason)
    values ('invoice_sent', business, repeat('a', 64), 'resend', 'sent', null), ('invoice_sent', business, repeat('b', 64), 'resend', 'failed', 'service_error');
  update public.email_log set provider_month_used = 41, provider_day_used = 3 where recipient_hash = repeat('a', 64);
  execute 'reset role';

  -- Members cannot read domains or the summary; administrators see per-business counts.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', member::text, true);
  if exists (select 1 from public.email_senders) then raise exception 'Members can read sending domains'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  summary := public.platform_email_summary();
  if not exists (select 1 from jsonb_array_elements(summary->'businesses') entry where entry->>'business_id' = business::text
      and (entry->>'sent_30d')::int >= 1 and (entry->>'not_delivered_30d')::int >= 1 and entry->>'last_sent_at' is not null) then
    raise exception 'Per-business counts missing: %', summary->'businesses';
  end if;
  if jsonb_array_length(summary->'days') <> 30 or (summary->'days'->29->>'sent')::int < 1 then raise exception 'Daily counts wrong: %', summary->'days'; end if;
  if summary->'platform'->>'sent_30d' is null then raise exception 'Hubwise counts missing: %', summary->'platform'; end if;
  if (summary->'provider_quota'->>'month_used')::int <> 41 then raise exception 'Provider quota not reported: %', summary->'provider_quota'; end if;
  summary := public.platform_email_business_summary(business);
  if jsonb_array_length(summary->'days') <> 30 or (summary->'days'->29->>'sent')::int < 1 or jsonb_array_length(summary->'week') < 1 then raise exception 'Business summary wrong: %', summary; end if;
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', member::text, true);
  if exists (select 1 from public.platform_email_settings) then raise exception 'Members can read email settings'; end if;
  execute 'reset role';

  if (select count(*) from public.platform_audit_log where entity_type = 'email_sender' and actor_id = actor and operation = 'DELETE') < 2 then raise exception 'Removals not audited'; end if;
end $$;
