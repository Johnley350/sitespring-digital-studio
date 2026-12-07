#!/bin/bash
# END-TO-END test on a SCRATCH PostgreSQL (never production): builds a fresh database, applies BOTH migrations, starts the REST stand-in, runs the real widget in a browser.
# Usage: PGHOST=<dir> PGPORT=5544 PGUSER=postgres test/e2e/run.sh
set -u; D="$(cd "$(dirname "$0")" && pwd)"; R="$D/../.."; P="psql -X -q -v ON_ERROR_STOP=1"
$P -d postgres -c "drop database if exists bk_e2e" -c "create database bk_e2e" 2>&1 | grep -v NOTICE
$P -d bk_e2e -f "$R/test/sql/bootstrap.sql" >/dev/null && $P -d bk_e2e -f "$R/supabase/migrations/20261208_booking_multitenant.sql" >/dev/null 2>&1 && $P -d bk_e2e -f "$R/supabase/migrations/20261209_booking_phase2.sql" >/dev/null 2>&1 || { echo "setup failed"; exit 1; }
$P -d bk_e2e <<'SQL' >/dev/null
insert into public.bk_businesses(slug,name,timezone,capacity,slot_minutes,notify_email,notifications_enabled,privacy_url,terms_url)
  values ('e2e-clinic','E2E Clinic','America/New_York',1,15,'desk@clinic.example',true,'https://clinic.example/privacy','https://clinic.example/terms');
update public.bk_businesses set privacy_url='https://example.test/privacy', booking_enabled=true where slug='lumen-lace';   -- scratch database only: the demo is seeded closed; this test opens it to exercise the widget
insert into public.bk_services(business_id,category,name,price_text,duration_min,sort_order) select id,'Dental','Check-up','$80',30,1 from public.bk_businesses where slug='e2e-clinic';
insert into public.bk_services(business_id,category,name,price_text,duration_min,sort_order) select id,'Dental','Cleaning','$120',45,2 from public.bk_businesses where slug='e2e-clinic';
insert into public.bk_hours(business_id,dow,open_time,close_time) select b.id,g,'08:00','12:00' from public.bk_businesses b, generate_series(1,5) g where b.slug='e2e-clinic';
SQL
python3 "$D/rpc_proxy.py" bk_e2e 8790 & PROXY=$!; sleep 1
E2E_DB=bk_e2e python3 "$D/widget_e2e.py"; RC=$?
kill $PROXY 2>/dev/null; exit $RC
