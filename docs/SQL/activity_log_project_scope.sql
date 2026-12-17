-- FEATURE: The Activity screen shows each project only its own entries. Without these columns every new activity entry is refused by the database (the log is written in the background, so nothing on screen says so) and the Activity screen cannot filter by project.
-- RUN BEFORE OR WITH the deploy of this change. Safe to run twice.
-- No earlier docs/SQL file creates activity_log, so this creates it when it is missing and then adds both tenant columns (CLAUDE.md landmine 12). It changes no existing row; old rows keep no project and are shown to platform owners and admins only.

create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  action text not null,
  actor text not null default 'system',
  entity_type text,
  entity_id text,
  summary text not null,
  meta jsonb not null default '{}'::jsonb
);

alter table public.activity_log
  add column if not exists project_id text,
  add column if not exists owner_user_id text;

create index if not exists activity_log_project_created_idx
  on public.activity_log (project_id, created_at desc);

-- New tables must have row-level security on (docs/SQL/enable_rls_lockdown.sql).
alter table public.activity_log enable row level security;
