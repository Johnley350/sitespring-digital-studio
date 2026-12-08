-- 1. Payments are financial records: never deleted as a side effect of deleting a project or invoice.
alter table public.payments drop constraint payments_project_id_fkey;
alter table public.payments add constraint payments_project_id_fkey
  foreign key (project_id) references public.projects(id) on delete restrict;
alter table public.payments drop constraint payments_invoice_id_fkey;
alter table public.payments add constraint payments_invoice_id_fkey
  foreign key (invoice_id) references public.invoices(id) on delete restrict;

-- 2. At most one paid payment per invoice.
create unique index payments_one_paid_per_invoice
  on public.payments (invoice_id) where payment_status = 'paid' and invoice_id is not null;

-- 3. Invoice guard: "paid" can only be reached through a recorded payment, and paid invoices are frozen.
create or replace function public.guard_invoice_integrity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'paid' or new.paid_at is not null then
      raise exception 'An invoice can only become paid by recording a payment (record_invoice_payment).' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.status = 'paid' and old.status <> 'paid' then
    if new.paid_at is null or not exists (
      select 1 from public.payments p where p.invoice_id = new.id and p.payment_status = 'paid') then
      raise exception 'An invoice can only be marked paid by recording a payment (record_invoice_payment).' using errcode = '23514';
    end if;
  end if;
  if old.status = 'paid' and (
       new.status is distinct from old.status or new.amount is distinct from old.amount
    or new.client_id is distinct from old.client_id or new.paid_at is distinct from old.paid_at) then
    raise exception 'A paid invoice cannot be changed. Its status, amount, client and paid date are locked.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_invoice_integrity() from public, anon, authenticated;
create trigger guard_invoice_integrity before insert or update on public.invoices
  for each row execute function public.guard_invoice_integrity();

-- 4. Payment guard: amount must match the invoice, no void invoices, paid payments on paid invoices are frozen.
create or replace function public.guard_payment_integrity() returns trigger
language plpgsql set search_path = '' as $$
declare inv_amount numeric; inv_status text;
begin
  if tg_op = 'DELETE' then
    if old.invoice_id is not null and old.payment_status = 'paid'
       and exists (select 1 from public.invoices i where i.id = old.invoice_id and i.status = 'paid') then
      raise exception 'A recorded payment on a paid invoice cannot be deleted.' using errcode = '23514';
    end if;
    return old;
  end if;
  if new.invoice_id is not null and new.payment_status = 'paid' then
    select amount, status into inv_amount, inv_status from public.invoices where id = new.invoice_id;
    if new.amount <> inv_amount then
      raise exception 'Payment amount must equal the invoice amount.' using errcode = '23514';
    end if;
    if inv_status = 'void' then
      raise exception 'Cannot record a payment on a void invoice.' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.invoice_id is not null and old.payment_status = 'paid'
     and (new.invoice_id is distinct from old.invoice_id or new.amount <> old.amount or new.payment_status <> old.payment_status)
     and exists (select 1 from public.invoices i where i.id = old.invoice_id and i.status = 'paid') then
    raise exception 'A recorded payment on a paid invoice cannot be changed.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_payment_integrity() from public, anon, authenticated;
create trigger guard_payment_integrity before insert or update or delete on public.payments
  for each row execute function public.guard_payment_integrity();

-- 5. Least privilege: signed-in users do not need these table privileges (row-level security does not cover TRUNCATE).
revoke truncate, references, trigger on table
  public.invoices, public.expenses, public.tasks, public.services, public.settings from authenticated;

-- 6. Services: text polish only. Prices, visibility and sort order are NOT changed.
update public.services set name = btrim(name) where name <> btrim(name);
update public.services s set price_note = v.note
from (values
 ('Website Design','Final cost depends on website size and features.'),
 ('Small Business Websites','For a professional small business website. Final price depends on pages, features, and project requirements.'),
 ('Landing Pages','Price for one landing page. Additional sections and features may affect the final price.'),
 ('E-commerce Website','Final price depends on features and project requirements.'),
 ('Website Redesign','Final cost depends on the current website and the changes requested.'),
 ('Website Content Layout','Price for organizing content on one website page. Larger projects are quoted separately.'),
 ('Mobile-Friendly Updates','Price depends on the number of pages and updates needed.'),
 ('Website Speed Optimization','Final price depends on the website platform, its size, and the issues found. Specific speed scores are not guaranteed.'),
 ('Website Security & Protection','Final price depends on the platform, website size, and protection needed. Hosting and third-party tool fees are separate. No website can be guaranteed completely secure.'),
 ('Monthly Website Maintenance','Billed per month. Price depends on website size and maintenance needs. Hosting and third-party fees are separate.'),
 ('Logo Design','Includes custom logo concepts and final approved logo files.'),
 ('Brand Identity','Includes brand colors, typography, and visual direction. Final price depends on project scope.'),
 ('Marketing Graphics','Price per graphic. Bundles and larger campaigns are quoted separately.'),
 ('SEO Optimization','Final price depends on the number of pages and the improvements needed. Search rankings and traffic are not guaranteed.'),
 ('Social Media Management','Platforms, posting frequency, and content needs are confirmed in a written quote before work begins. Ad spend and third-party tool fees are separate. Results are not guaranteed.')
) as v(n, note) where lower(btrim(s.name)) = lower(v.n);
update public.services set description = btrim(description) || '.' where description !~ '[.!?]\s*$';
create unique index services_name_unique on public.services (lower(btrim(name)));