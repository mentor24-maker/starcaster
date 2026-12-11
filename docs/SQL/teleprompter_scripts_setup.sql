-- FEATURE: teleprompter scripts are kept only in the browser that loaded them
-- RUN AFTER docs/SQL/video_studio_setup.sql
--
-- teleprompter_scripts_setup.sql
-- Scripts saved from Assets › Teleprompter, so they follow Dane to any device
-- he signs in on. Task SC-984 (slice 1 of 2; slice 2, SC-985, ties a recording
-- to the script it was read from, by this table's id).
--
--   teleprompter_scripts    one row per saved script
--
-- The store is lib/teleprompterScriptsStore.js. Settings (speed, text size,
-- mirror and the rest) are NOT here: they belong to the device and the rig in
-- front of it, and stay in the browser.
--
-- BOTH tenant columns (CLAUDE.md landmine 12): project_id is text, and
-- owner_user_id is there so lib/projectScope.js's probe keeps stamping the
-- tenant. RLS on, no policies, like every table. Safe to run twice.

create table if not exists public.teleprompter_scripts (
  id              uuid primary key default gen_random_uuid(),
  project_id      text not null,
  owner_user_id   text,
  title           text not null default '',
  body            text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_teleprompter_scripts_project_updated
  on public.teleprompter_scripts (project_id, updated_at);

create or replace function public.teleprompter_scripts_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists teleprompter_scripts_touch_updated_at on public.teleprompter_scripts;
create trigger teleprompter_scripts_touch_updated_at
  before update on public.teleprompter_scripts
  for each row execute function public.teleprompter_scripts_touch_updated_at();

alter table public.teleprompter_scripts enable row level security;
