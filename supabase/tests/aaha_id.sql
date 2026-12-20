-- Rollback-only checks for 202612200002_aaha_id.sql.
begin;
create function pg_temp.refused(p_sql text, p_like text) returns void language plpgsql as $$
declare message text;
begin
  begin execute p_sql; exception when others then message := sqlerrm; end;
  if message is null then raise exception 'Allowed, expected "%": %', p_like, p_sql; end if;
  if message not like p_like then raise exception 'Refused with "%", expected "%": %', message, p_like, p_sql; end if;
end; $$;
do $$
declare aaha uuid; other uuid;
begin
  select id into strict aaha from public.businesses where slug='aaha';
  if exists(select 1 from public.businesses where slug='ahaa') then raise exception 'The old id is still in use'; end if;
  if public.business_login_branding('ahaa') is null then raise exception 'Old links no longer find Aaha'; end if;
  select id into other from public.businesses where id<>aaha order by created_at limit 1;
  if other is not null then
    perform pg_temp.refused(format('update public.businesses set slug=%L where id=%L','ahaa',other), '%reserved%');
    perform pg_temp.refused(format('update public.businesses set slug=%L where id=%L','aaha',other), '%reserved%');
  end if;
  perform pg_temp.refused($q$insert into public.businesses(name,slug) values ('Copy','ahaa')$q$, '%reserved%');
  -- Aaha's own record may move between its two spellings, and back.
  update public.businesses set slug='ahaa' where id=aaha;
  update public.businesses set slug='aaha' where id=aaha;
end; $$;
select 'aaha_id passed' as result;
rollback;
