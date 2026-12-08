-- RLS behaviour matrix (SCRATCH ONLY). Seeds fixed rows as the superuser, then runs the same statements as three actors:
-- anon, a signed-in user with no admin role, and a signed-in admin. Each outcome is printed. Run it inside a transaction that is
-- rolled back, and compare the output before and after a policy change: identical output means identical access.
begin;

insert into public.clients (id, full_name, email) values ('00000000-0000-0000-0000-00000000c001', 'Matrix Client', 'client@matrix.test');
insert into public.projects (id, client_id, project_name, service_type) values ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-00000000c001', 'Matrix Project', 'Logo Maker');
insert into public.deliverables (id, project_id, file_name, file_url) values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000b001', 'f.pdf', 'https://example.test/f.pdf');
insert into public.payments (id, project_id, amount, payment_status) values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000b001', 10, 'pending');
insert into public.service_requests (id, full_name, email, service_type) values ('00000000-0000-0000-0000-00000000f001', 'Seed Lead', 'lead@matrix.test', 'Logo Maker');

create or replace function pg_temp.step(label text, q text) returns text language plpgsql as $$
declare n bigint := 0;
begin
  execute q;
  get diagnostics n = row_count;
  return label || ' ok rows=' || n;
exception
  when insufficient_privilege then return label || ' denied';
  when others then return label || ' error ' || sqlstate;
end $$;

create or replace function pg_temp.run_matrix() returns setof text language plpgsql as $$
declare
  actor record;
  steps text[][] := array[
    array['sel_clients',      'select 1 from public.clients'],
    array['sel_projects',     'select 1 from public.projects'],
    array['sel_deliverables', 'select 1 from public.deliverables'],
    array['sel_payments',     'select 1 from public.payments'],
    array['sel_requests',     'select 1 from public.service_requests'],
    array['ins_req_new',      $q$insert into public.service_requests (full_name, email, service_type, status) values ('N', 'n@matrix.test', 'Logo Maker', 'new')$q$],
    array['ins_req_quoted',   $q$insert into public.service_requests (full_name, email, service_type, status) values ('Q', 'q@matrix.test', 'Logo Maker', 'quoted')$q$],
    array['ins_req_linked',   $q$insert into public.service_requests (full_name, email, service_type, status, client_id) values ('L', 'l@matrix.test', 'Logo Maker', 'new', '00000000-0000-0000-0000-00000000c001')$q$],
    array['upd_req_message',  $q$update public.service_requests set message = 'm' where id = '00000000-0000-0000-0000-00000000f001'$q$],
    array['upd_req_status',   $q$update public.service_requests set status = 'reviewing' where id = '00000000-0000-0000-0000-00000000f001'$q$],
    array['upd_client_phone', $q$update public.clients set phone = '1' where id = '00000000-0000-0000-0000-00000000c001'$q$],
    array['ins_client',       $q$insert into public.clients (full_name, email) values ('X', 'x@matrix.test')$q$],
    array['upd_project',      $q$update public.projects set status = 'active' where id = '00000000-0000-0000-0000-00000000b001'$q$],
    array['upd_payment',      $q$update public.payments set payment_status = 'failed' where id = '00000000-0000-0000-0000-00000000e001'$q$],
    array['del_deliverable',  $q$delete from public.deliverables where id = '00000000-0000-0000-0000-00000000d001'$q$],
    array['del_request',      $q$delete from public.service_requests where id = '00000000-0000-0000-0000-00000000f001'$q$]
  ];
  i int;
begin
  for actor in
    select * from (values
      ('actor=anon',          'anon',          '{}'::text),
      ('actor=user',          'authenticated', '{"sub":"11111111-1111-1111-1111-111111111111"}'::text),
      ('actor=admin',         'authenticated', '{"sub":"22222222-2222-2222-2222-222222222222","app_metadata":{"role":"admin"}}'::text)
    ) v(label, role_name, claims)
  loop
    perform set_config('request.jwt.claims', actor.claims, true);
    execute format('set local role %I', actor.role_name);
    return next actor.label;
    for i in 1 .. array_length(steps, 1) loop
      return next '  ' || pg_temp.step(steps[i][1], steps[i][2]);
    end loop;
    execute 'reset role';
  end loop;
end $$;

select line from pg_temp.run_matrix() as line;

rollback;
