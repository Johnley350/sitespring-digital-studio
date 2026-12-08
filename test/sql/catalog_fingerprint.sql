-- Read-only catalog fingerprint of schema public: one row per category with a row count and an md5 of its sorted rows.
-- The same text runs on production (through the Supabase read-only SQL tool) and on a scratch database; the rows must match.
-- Known, documented exclusions: MAINTAIN privileges (PostgreSQL 17 only) and the platform's own event triggers.
select cat, count(*) as n, md5(string_agg(x, E'\n' order by x collate "C")) as fingerprint
from (
  select 'relations' as cat, c.relname || ':' || c.relkind::text as x
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
  union all
  select 'columns', c.relname || '.' || lpad(a.attnum::text, 2, '0') || ' ' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
         || ' notnull=' || a.attnotnull::text || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
  union all
  select 'constraints', c.relname || '.' || k.conname || ' ' || pg_get_constraintdef(k.oid)
    from pg_constraint k
    join pg_class c on c.oid = k.conrelid
   where k.connamespace = 'public'::regnamespace
  union all
  select 'indexes', i.tablename || '.' || i.indexname || ' ' || i.indexdef
    from pg_indexes i
   where i.schemaname = 'public'
  union all
  select 'triggers', c.relname || '.' || t.tgname || ' ' || pg_get_triggerdef(t.oid)
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
   where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all
  select 'rls', c.relname || ' enabled=' || c.relrowsecurity::text || ' force=' || c.relforcerowsecurity::text
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  union all
  select 'policies', p.tablename || '.' || p.policyname || ' ' || p.permissive || ' ' || p.cmd
         || ' roles=' || array_to_string(p.roles, ',') || ' using=' || coalesce(p.qual, '-') || ' check=' || coalesce(p.with_check, '-')
    from pg_policies p
   where p.schemaname = 'public'
  union all
  select 'table_privileges', c.relname || ' ' || case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end || ' ' || a.privilege_type
    from pg_class c
    cross join lateral aclexplode(c.relacl) a
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.privilege_type <> 'MAINTAIN'
  union all
  select 'sequence_acl', c.relname || ' ' || coalesce(array_to_string(c.relacl, ','), 'NULL')
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
  union all
  select 'functions', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') md5=' || md5(pg_get_functiondef(p.oid))
         || ' acl=' || coalesce(array_to_string(p.proacl, ','), 'NULL')
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
  union all
  select 'event_triggers', e.evtname || ' ' || e.evtevent || ' ' || e.evtfoid::regproc::text || ' enabled=' || e.evtenabled::text
    from pg_event_trigger e
   where e.evtfoid::regproc::text = 'rls_auto_enable'
) s
group by cat
order by cat;
