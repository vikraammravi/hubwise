-- Each branch chooses which catalog items its own Place Order page shows.
--
-- Everything is shown by default, new items included, so only the items a branch turned off are stored.
-- This is a display choice of the branch: it changes no price, stock, order or inventory count, and orders
-- already placed keep their items. Only the branch's own manager can read or change it.
-- Apply before deploying the app that uses it; nothing existing changes.
begin;

create table public.branch_hidden_items (
  business_id uuid not null default public.current_business_id() references public.businesses(id) on delete cascade,
  location_id uuid not null default public.current_location(),
  item_id uuid not null,
  hidden_at timestamptz not null default now(),
  primary key (location_id, item_id),
  foreign key (business_id, location_id) references public.locations(business_id, id) on delete cascade,
  foreign key (business_id, item_id) references public.catalog_items(business_id, id) on delete cascade
);
create index branch_hidden_items_item on public.branch_hidden_items(business_id, item_id);

alter table public.branch_hidden_items enable row level security;
revoke all on public.branch_hidden_items from public, anon, authenticated;
grant select, delete on public.branch_hidden_items to authenticated;
-- The branch and business always come from the signed-in manager, never from the request.
grant insert (item_id) on public.branch_hidden_items to authenticated;

create policy business_boundary on public.branch_hidden_items as restrictive for all to authenticated
  using (business_id = (select public.current_business_id())) with check (business_id = (select public.current_business_id()));
create policy branch_hidden_items_manager on public.branch_hidden_items for all to authenticated
  using (public."current_role"() = 'BRANCH_MANAGER' and location_id = (select public.current_location()))
  with check (public."current_role"() = 'BRANCH_MANAGER' and location_id = (select public.current_location()));

notify pgrst, 'reload schema';
commit;
