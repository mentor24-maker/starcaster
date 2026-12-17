-- FEATURE: Without this, rules that tidy imported page text cannot be saved at all (the app refuses until each rule can name its owner project), and the two existing rules stop applying to imports.
-- RUN AFTER docs/SQL/content_transform_handlers.sql
--
-- SC-1105: each content-transform rule belongs to one project, or is marked
-- shared (applies to every site; only a platform owner/admin can make one).
-- The two rules that exist today are kept, as shared.

alter table public.content_transform_handlers
  add column if not exists shared        boolean not null default false,
  add column if not exists project_id    text,
  add column if not exists owner_user_id text;

-- Rules created before this change had no owner: keep them working for every
-- site, exactly as they do today. Rows made after this runs are not touched.
update public.content_transform_handlers
   set shared = true
 where project_id is null
   and shared = false;

create index if not exists idx_content_transform_handlers_project
  on public.content_transform_handlers (project_id);

comment on table public.content_transform_handlers is
  'HTML transformation rules applied during content extraction. A rule applies to its own project_id only, unless shared = true (every project; platform owner/admin only).';
