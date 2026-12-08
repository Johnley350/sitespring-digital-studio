alter table public.projects drop constraint projects_client_id_fkey,
  add constraint projects_client_id_fkey foreign key (client_id) references public.clients(id) on delete restrict;
alter table public.tasks drop constraint tasks_project_id_fkey,
  add constraint tasks_project_id_fkey foreign key (project_id) references public.projects(id) on delete restrict;
alter table public.deliverables drop constraint deliverables_project_id_fkey,
  add constraint deliverables_project_id_fkey foreign key (project_id) references public.projects(id) on delete restrict;