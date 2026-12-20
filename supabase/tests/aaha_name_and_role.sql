-- Rollback-only checks for 202612200001_aaha_name_and_role.sql (run before or after 202612200002_aaha_id.sql).
begin;
do $$
declare business public.businesses%rowtype; found_name text;
begin
  select * into strict business from public.businesses where slug in ('ahaa','aaha');
  if business.name <> 'Aaha' then raise exception 'The business is still called %', business.name; end if;
  if not exists(select 1 from pg_roles where rolname='aaha_operations' and not rolcanlogin and not rolbypassrls and not rolsuper) then raise exception 'The renamed role is missing or changed'; end if;
  if exists(select 1 from pg_roles where rolname='ahaa_operations') then raise exception 'The old role name is still there'; end if;
  if not exists(select 1 from pg_policies where 'aaha_operations' = any(roles)) then raise exception 'The role lost its policies'; end if;
  if pg_get_functiondef('public.guard_profile_access'::regproc) !~ 'aaha_operations' or pg_get_functiondef('public.activate_platform_business'::regproc) !~ 'aaha_operations'
    then raise exception 'A function still checks the old role name'; end if;
  foreach found_name in array array['aaha','ahaa'] loop
    if public.business_login_branding(found_name)->>'name' is distinct from coalesce(nullif(business.settings->'branding'->>'display_name',''),'Aaha')
      then raise exception 'Sign-in does not find Aaha as %', found_name; end if;
  end loop;
  if public.business_login_branding('aaha-other') is not null or public.business_login_branding('no-such-business') is not null then raise exception 'Sign-in found another business'; end if;
end; $$;
select 'aaha_name_and_role passed' as result;
rollback;
