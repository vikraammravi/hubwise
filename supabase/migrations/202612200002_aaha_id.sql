-- Aaha's name, part 2 of 2 (December 2026). Install only after the app that understands both spellings is live.
-- Aaha's id becomes "aaha", the spelling of its public address. "ahaa" stays reserved, so no other business can take it,
-- and Aaha's own record is the only one allowed to move between its two spellings.
begin;
create or replace function public.guard_reserved_business_address()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' and new.slug is not distinct from old.slug then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.slug in ('aaha', 'ahaa') and new.slug in ('aaha', 'ahaa') then
    return new;
  end if;

  if new.slug in ('aaha', 'ahaa', 'accept-invite', 'activate-account', 'admin', 'api', 'auth', 'b', 'branch',
                  'employee', 'forgot-password', 'hubwise', 'login', 'set-password', 'superadmin', 'workspaces') then
    raise exception 'That business address is reserved. Choose a different address.' using errcode = '22023';
  end if;

  return new;
end;
$function$;

update public.businesses set slug='aaha', updated_at=clock_timestamp() where slug='ahaa';
commit;
