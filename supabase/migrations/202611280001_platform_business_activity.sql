-- Superadmin activity timeline for one business, read from the existing platform_audit_log
-- (business changes, memberships, owner invitations). Read-only, platform administrators only.
-- Returns events newest first with who did it, what changed (field names only for settings,
-- never their values) and, for memberships, the member's email and role.
-- Release order: apply before deploying app code that calls it.
begin;

create or replace function public.platform_business_activity(p_business_id uuid, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 business_key text := p_business_id::text;
 row_limit integer := least(greatest(coalesce(p_limit,50),1),200);
 result jsonb;
begin
 if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode='42501'; end if;
 if p_business_id is null then raise exception 'Choose a business' using errcode='22023'; end if;
 select coalesce(jsonb_agg(event order by at desc, id desc), '[]'::jsonb) into result from (
   select l.created_at at, l.id, jsonb_build_object(
     'at', l.created_at,
     'actor', actor.email,
     'type', l.entity_type,
     'operation', l.operation,
     'status_from', case when l.entity_type='businesses' then l.previous_value->>'status' end,
     'status_to', case when l.entity_type='businesses' then l.next_value->>'status' end,
     -- Field names that changed; settings are reported per key (branding, invoice_contact, ai_scan).
     'changed', case when l.entity_type='businesses' and l.operation='UPDATE' then (
        select coalesce(jsonb_agg(field order by field), '[]'::jsonb) from (
          select f.key field from jsonb_each(coalesce(l.next_value,'{}'::jsonb)) f
           where f.key not in ('updated_at','settings') and (l.previous_value->f.key) is distinct from f.value
          union
          select 'settings.'||s.key from jsonb_each(coalesce(l.next_value->'settings','{}'::jsonb)) s
           where (l.previous_value->'settings'->s.key) is distinct from s.value
          union
          select 'settings.'||s.key from jsonb_each(coalesce(l.previous_value->'settings','{}'::jsonb)) s
           where not (coalesce(l.next_value->'settings','{}'::jsonb) ? s.key)
        ) fields) end,
     'role', case when l.entity_type in ('business_memberships','new_business_owner') then coalesce(l.next_value->>'role', l.previous_value->>'role') end,
     'member_status', case when l.entity_type='business_memberships' then coalesce(l.next_value->>'status', l.previous_value->>'status') end,
     'member', member.email
   ) event
   from public.platform_audit_log l
   left join auth.users actor on actor.id = l.actor_id
   left join auth.users member on l.entity_type in ('business_memberships','new_business_owner')
     and member.id::text = split_part(l.entity_id, '/', 2)
   where (l.entity_type in ('businesses','owner_invitation') and l.entity_id = business_key)
      or (l.entity_type in ('business_memberships','new_business_owner') and l.entity_id like business_key || '/%')
   order by l.created_at desc, l.id desc
   limit row_limit
 ) events;
 return result;
end; $$;
revoke all on function public.platform_business_activity(uuid,integer) from public, anon;
grant execute on function public.platform_business_activity(uuid,integer) to authenticated;

notify pgrst,'reload schema';
commit;
