-- SIX SERVICES CATALOG. PREPARED, NOT APPLIED TO PRODUCTION (needs the Founder's approval).
-- Data only: no table, column, policy or function changes, and no row is deleted.
--   * 'Website Design' (existing, price 499.00) keeps its price. Its description and sort order change to the six-service copy.
--   * Five services are inserted with no price, so the site shows "Custom quote" until a price is set.
--   * Every other service is set inactive. Its name, description and price are kept, so it can be reactivated.
-- Prices are not changed anywhere. Applying this file is reversible: set is_active = true on the old rows to restore them.

begin;

update public.services
   set description = 'Customize layouts and visual designs.',
       category    = 'Website',
       sort_order  = 3,
       is_active   = true
 where lower(btrim(name)) = 'website design';

insert into public.services (name, category, description, sort_order, is_active)
select v.name, v.category, v.description, v.sort_order, true
  from (values
    ('Website Builder',     'Website',   'Build professional websites.',                 1),
    ('Logo Maker',          'Brand',     'Create business logos.',                       2),
    ('Brand Kit',           'Brand',     'Create brand colors, fonts, and identity.',    4),
    ('SEO Tools',           'Marketing', 'Improve website search visibility.',           5),
    ('Social Media Design', 'Marketing', 'Create graphics for social media.',            6)
  ) as v(name, category, description, sort_order)
 where not exists (select 1 from public.services s where lower(btrim(s.name)) = lower(v.name));

update public.services
   set is_active = false
 where lower(btrim(name)) not in ('website builder', 'logo maker', 'website design', 'brand kit', 'seo tools', 'social media design');

commit;
