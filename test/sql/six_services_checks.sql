-- Checks for supabase/migrations/20261213000000_six_services_catalog.sql. SCRATCH ONLY (run by test/sql/six_services_test.sh).
-- Needs the psql variable MIG = absolute path of the migration file. Any failed check stops the script with an error.
\set ON_ERROR_STOP on

-- Snapshot of the production rows before the migration.
create temp table snap_before as
  select id, name, category, description, price_from, price_note, sort_order, is_active from public.services;

do $$
begin
  if (select count(*) from snap_before) <> 16 then raise exception 'seed: expected 16 production rows'; end if;
  if (select count(*) from snap_before where is_active) <> 16 then raise exception 'seed: expected 16 active rows'; end if;
  raise notice 'ok 1: seed is the 16 production rows, all active';
end $$;

-- Run 1.
\i :MIG

create temp table snap_run1 as
  select id, name, category, description, price_from, price_note, sort_order, is_active from public.services;

do $$
declare
  six text[] := array['Website Builder', 'Logo Maker', 'Website Design', 'Brand Kit', 'SEO Tools', 'Social Media Design'];
begin
  if (select count(*) from public.services) <> 21 then
    raise exception 'run 1: expected 21 rows (16 kept + 5 added), found %', (select count(*) from public.services);
  end if;
  if (select count(*) from public.services where is_active) <> 6 then
    raise exception 'run 1: expected exactly 6 active services, found %', (select count(*) from public.services where is_active);
  end if;
  if (select array_agg(name order by sort_order) from public.services where is_active) <> six then
    raise exception 'run 1: active names or order wrong: %', (select array_agg(name order by sort_order) from public.services where is_active);
  end if;
  if (select array_agg(sort_order order by sort_order) from public.services where is_active) <> array[1, 2, 3, 4, 5, 6] then
    raise exception 'run 1: sort orders of the six are not 1..6';
  end if;
  raise notice 'ok 2: 21 rows, exactly six active, named and ordered as specified';
end $$;

do $$
begin
  -- Each of the six has the exact category, description and sort order from the approved copy.
  if (select count(*)
        from public.services s
        join (values
          ('Website Builder',     'Website',   'Build professional websites.',                 1),
          ('Logo Maker',          'Brand',     'Create business logos.',                       2),
          ('Website Design',      'Website',   'Customize layouts and visual designs.',        3),
          ('Brand Kit',           'Brand',     'Create brand colors, fonts, and identity.',    4),
          ('SEO Tools',           'Marketing', 'Improve website search visibility.',           5),
          ('Social Media Design', 'Marketing', 'Create graphics for social media.',            6)
        ) as v(name, category, description, sort_order) on s.name = v.name
       where s.is_active and s.category = v.category and s.description = v.description and s.sort_order = v.sort_order) <> 6 then
    raise exception 'run 1: copy, category or sort order of a service does not match the approved list';
  end if;
  raise notice 'ok 3: category, description and sort order of all six match';
end $$;

do $$
begin
  -- Website Design keeps its existing price. The five new services have no price yet (shown as "Custom quote").
  if (select price_from from public.services where name = 'Website Design') <> 499.00 then
    raise exception 'run 1: Website Design price changed';
  end if;
  if (select count(*) from public.services where is_active and price_from is null) <> 5 then
    raise exception 'run 1: expected the five new services to have no price, found %',
      (select count(*) from public.services where is_active and price_from is null);
  end if;
  -- No price, description or note changed for any row that existed before the migration.
  if exists (
    select 1 from public.services s join snap_before b using (id)
     where (s.name, s.category, s.price_from, s.price_note) is distinct from (b.name, b.category, b.price_from, b.price_note)
  ) then
    raise exception 'run 1: a name, category, price or note of an existing row changed';
  end if;
  -- Every row that existed before is still there.
  if (select count(*) from snap_before b join public.services s using (id)) <> 16 then
    raise exception 'run 1: an existing row was deleted';
  end if;
  raise notice 'ok 4: prices and notes unchanged, no rows deleted, five new services unpriced';
end $$;

do $$
begin
  -- Every service not in the six is inactive, and its description is unchanged (so it can be reactivated).
  if exists (
    select 1 from public.services s join snap_before b using (id)
     where b.name not in ('Website Builder', 'Logo Maker', 'Website Design', 'Brand Kit', 'SEO Tools', 'Social Media Design')
       and (s.is_active or s.description is distinct from b.description)
  ) then
    raise exception 'run 1: a service outside the six is still active, or its description changed';
  end if;
  raise notice 'ok 5: all 15 other services are inactive with their details kept';
end $$;

-- Run 2: the same file again must change nothing.
\i :MIG

create temp table snap_run2 as
  select id, name, category, description, price_from, price_note, sort_order, is_active from public.services;

do $$
begin
  if (select count(*) from public.services) <> 21 then
    raise exception 'run 2: row count changed to %', (select count(*) from public.services);
  end if;
  if exists (select * from snap_run1 except select * from snap_run2)
     or exists (select * from snap_run2 except select * from snap_run1) then
    raise exception 'run 2: data changed on the second run (not idempotent)';
  end if;
  raise notice 'ok 6: second run changes nothing';
end $$;
