-- Email templates edited in the console: the words of the forgot-password, password-changed and
-- invoice emails. A row with no business is the default for every business (and the console); a
-- business's own row replaces it for that business. Without a row the app's built-in words are used.
-- Only the text is stored: the layout, links and attachments stay in the app, and every value is put
-- in as text (never HTML) when an email is sent. The app also checks which {placeholders} each email
-- allows before saving; the database keeps the kinds and lengths in bounds.
-- Platform administrators read them (RLS) and change them through the two functions below, which
-- record who changed what in platform_audit_log. Deleted with their business.
-- Release order: apply before deploying app code that reads or edits templates.
begin;

create table public.email_templates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete cascade,
  kind text not null check (kind in ('password_reset', 'password_changed', 'invoice_sent')),
  subject text not null check (char_length(btrim(subject)) between 1 and 150),
  heading text not null check (char_length(btrim(heading)) between 1 and 150),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  button text not null check (char_length(btrim(button)) between 1 and 40),
  footer text not null default '' check (char_length(footer) <= 400),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references auth.users(id) on delete set null
);
create unique index email_templates_business_kind on public.email_templates (business_id, kind) where business_id is not null;
create unique index email_templates_default_kind on public.email_templates (kind) where business_id is null;

alter table public.email_templates enable row level security;
create policy email_templates_platform_read on public.email_templates for select to authenticated
  using (public.platform_is_administrator());
revoke all on public.email_templates from anon, authenticated;
grant select on public.email_templates to authenticated;

create trigger email_template_audit after insert or update or delete on public.email_templates
  for each row execute function public.audit_platform_change();

-- Saves a template for a business (or the default when p_business_id is null) and returns it.
create or replace function public.platform_save_email_template(p_business_id uuid, p_kind text, p_subject text,
  p_heading text, p_body text, p_button text, p_footer text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare saved public.email_templates%rowtype;
begin
  if not public.platform_is_administrator() then
    raise exception 'Platform access is required' using errcode = '42501';
  end if;
  if p_business_id is not null and not exists (select 1 from public.businesses where id = p_business_id) then
    raise exception 'Business not found' using errcode = 'P0002';
  end if;
  update public.email_templates set subject = btrim(p_subject), heading = btrim(p_heading), body = btrim(p_body),
      button = btrim(p_button), footer = btrim(coalesce(p_footer, '')), updated_at = clock_timestamp(), updated_by = auth.uid()
    where kind = p_kind and business_id is not distinct from p_business_id
    returning * into saved;
  if not found then
    insert into public.email_templates (business_id, kind, subject, heading, body, button, footer, updated_by)
      values (p_business_id, p_kind, btrim(p_subject), btrim(p_heading), btrim(p_body), btrim(p_button), btrim(coalesce(p_footer, '')), auth.uid())
      returning * into saved;
  end if;
  return jsonb_build_object('kind', saved.kind, 'business_id', saved.business_id, 'subject', saved.subject, 'heading', saved.heading,
    'body', saved.body, 'button', saved.button, 'footer', saved.footer, 'updated_at', saved.updated_at);
end; $$;

-- Goes back to the default (for a business) or to the built-in words (for the default). True when one was removed.
create or replace function public.platform_reset_email_template(p_business_id uuid, p_kind text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.platform_is_administrator() then
    raise exception 'Platform access is required' using errcode = '42501';
  end if;
  delete from public.email_templates where kind = p_kind and business_id is not distinct from p_business_id;
  return found;
end; $$;

revoke all on function public.platform_save_email_template(uuid, text, text, text, text, text, text),
  public.platform_reset_email_template(uuid, text) from public, anon;
grant execute on function public.platform_save_email_template(uuid, text, text, text, text, text, text),
  public.platform_reset_email_template(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
