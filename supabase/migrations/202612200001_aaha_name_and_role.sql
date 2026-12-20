-- Aaha's name, part 1 of 2 (December 2026). Safe with the app before and after its release.
-- The business is shown as "Aaha" (it was "Ahaa"); the internal role takes the same spelling; and the
-- sign-in lookup accepts both spellings of Aaha's id, so the app can use "aaha" before the id itself changes.
begin;
update public.businesses set name='Aaha', updated_at=clock_timestamp() where slug in ('ahaa','aaha') and name='Ahaa';

alter role ahaa_operations rename to aaha_operations;

create or replace function public.activate_platform_business(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 business public.businesses%rowtype;
 table_name text;
 owner_count integer;
begin
 if not public.platform_is_administrator() then raise exception 'Platform access is required' using errcode='42501'; end if;
 if to_regprocedure('public.current_business_id()') is null then raise exception 'Business isolation is not installed' using errcode='55000'; end if;
 if not exists(select 1 from pg_catalog.pg_roles where rolname='aaha_operations' and not rolcanlogin and not rolbypassrls and not rolsuper) then
   raise exception 'Business isolation is not ready' using errcode='55000';
 end if;
 foreach table_name in array array['locations','catalog_categories','catalog_units','catalog_items','orders','order_lines',
   'pickup_requests','pickup_request_lines','branch_inventory_counts','branch_inventory_lines','weekly_invoices',
   'weekly_invoice_publications','invoice_edits','catering_events','purchase_receipts'] loop
   if not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
     where n.nspname='public' and c.relname=table_name and c.relrowsecurity)
     or not exists(select 1 from pg_catalog.pg_policies p where p.schemaname='public' and p.tablename=table_name
       and p.policyname='business_boundary' and p.permissive='RESTRICTIVE'
       and p.qual like '%business_id%' and p.qual like '%current_business_id%'
       and p.with_check like '%business_id%' and p.with_check like '%current_business_id%') then
     raise exception 'Business isolation is not ready' using errcode='55000';
   end if;
 end loop;
 if exists(select 1 from public.businesses where status='active' and not isolation_ready) then
   raise exception 'An active business is not isolated' using errcode='55000';
 end if;
 select * into business from public.businesses where id=p_business_id for update;
 if not found then raise exception 'Business was not found' using errcode='P0002'; end if;
 if business.status<>'provisioning' or business.isolation_ready then raise exception 'Business is not awaiting activation' using errcode='55000'; end if;
 select count(*) into owner_count from public.business_memberships m join public.profiles p on p.id=m.user_id
   where m.business_id=p_business_id and m.role::text='CENTRAL_ADMIN' and m.status::text='active' and p.status::text='active';
 if owner_count<>1 then raise exception 'Assign exactly one active business admin before activation' using errcode='55000'; end if;
 update public.businesses set status='active',isolation_ready=true,updated_at=clock_timestamp()
   where id=p_business_id returning * into business;
 return jsonb_build_object('id',business.id,'name',business.name,'slug',business.slug,'status',business.status,'isolation_ready',business.isolation_ready);
end; $function$;

create or replace function public.guard_profile_access()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if current_user in ('authenticated','anon','aaha_operations') then
   if tg_op='INSERT' then raise exception 'Use business member management'; end if;
   if new.id is distinct from old.id or new.role is distinct from old.role or new.status is distinct from old.status
   or new.location_id is distinct from old.location_id or new.email is distinct from old.email then raise exception 'Use business member management'; end if;
   if old.id<>app_private.request_user_id() then raise exception 'Use business member management'; end if;
 end if;
 return new;
end; $function$;

create or replace function public.business_login_branding(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare business public.businesses%rowtype; branding jsonb;
begin
 if p_slug is null or length(p_slug) not between 2 and 60 or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then return null; end if;
 select * into business from public.businesses where (slug=p_slug or (p_slug in ('aaha','ahaa') and slug in ('aaha','ahaa'))) and status='active' and isolation_ready;
 if not found then return null; end if;
 branding := coalesce(business.settings->'branding','{}'::jsonb);
 return jsonb_build_object(
   'name', coalesce(nullif(branding->>'display_name',''), business.name),
   'accent', branding->>'accent',
   'logo_url', branding->>'logo_url',
   'palette', case when branding->>'palette'='warm' then 'warm' else 'neutral' end);
end; $function$;
commit;
