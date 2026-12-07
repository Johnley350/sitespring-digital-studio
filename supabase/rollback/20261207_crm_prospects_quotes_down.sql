-- ROLLBACK for supabase/migrations/20261207_crm_prospects_quotes.sql ONLY.
-- Removes the prospects and quotes tables, their policies, triggers, indexes and the quote number sequence.
-- Touches nothing else: no clients, invoices, payments, projects, booking (bk_*) or PayPal objects, and no existing policy or grant.
-- WARNING: deletes prospect and quote RECORDS (sales history). The script REFUSES to run while either table holds any row.
-- To proceed: export the two tables first (Dashboard SQL editor: select * from public.prospects; select * from public.quotes;) and keep the export
-- privately, delete the rows yourself, then run this file. Founder approval required. Single transaction: any error changes nothing.
begin;
do $$ begin
  if to_regclass('public.prospects') is not null and exists (select 1 from public.prospects) then
    raise exception 'REFUSED: public.prospects has rows. Export them first (see header), then remove them, then run again.';
  end if;
  if to_regclass('public.quotes') is not null and exists (select 1 from public.quotes) then
    raise exception 'REFUSED: public.quotes has rows. Export them first (see header), then remove them, then run again.';
  end if;
end $$;
drop policy if exists sitespring_admin_all_prospects on public.prospects;
drop policy if exists sitespring_admin_all_quotes on public.quotes;
drop trigger if exists set_updated_at on public.prospects;
drop trigger if exists set_updated_at on public.quotes;
drop table if exists public.quotes;
drop table if exists public.prospects;
drop sequence if exists public.quote_number_seq;
commit;
