-- RLS performance fixes. PREPARED, NOT APPLIED TO PRODUCTION. Access rules do not change; only how the JWT is read changes.
-- 1. auth_rls_initplan (5 policies): (select auth.jwt()) is evaluated once per statement instead of once per row.
-- 2. multiple_permissive_policies on service_requests (INSERT for authenticated): the admin ALL policy and the public submit
--    policy are replaced by one INSERT policy with the same rule (submit check OR admin). Admin SELECT, UPDATE and DELETE
--    policies keep the same rule. anon keeps INSERT only, under the same submit check.

-- 1. Admin policies on clients, projects, deliverables, payments
drop policy if exists sitespring_admin_all_clients on public.clients;
create policy sitespring_admin_all_clients on public.clients for all to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin')
  with check ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

drop policy if exists sitespring_admin_all_projects on public.projects;
create policy sitespring_admin_all_projects on public.projects for all to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin')
  with check ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

drop policy if exists sitespring_admin_all_deliverables on public.deliverables;
create policy sitespring_admin_all_deliverables on public.deliverables for all to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin')
  with check ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

drop policy if exists sitespring_admin_all_payments on public.payments;
create policy sitespring_admin_all_payments on public.payments for all to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin')
  with check ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

-- 2. service_requests: one permissive policy per role and action
drop policy if exists sitespring_admin_all_service_requests on public.service_requests;
drop policy if exists sitespring_public_submit_new_request on public.service_requests;

create policy sitespring_admin_select_service_requests on public.service_requests for select to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

create policy sitespring_admin_update_service_requests on public.service_requests for update to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin')
  with check ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

create policy sitespring_admin_delete_service_requests on public.service_requests for delete to authenticated
  using ((((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin');

create policy sitespring_insert_service_requests on public.service_requests for insert to anon, authenticated
  with check (
    (status = 'new' and client_id is null and project_id is null)
    or (((select auth.jwt()) -> 'app_metadata') ->> 'role') = 'admin'
  );
