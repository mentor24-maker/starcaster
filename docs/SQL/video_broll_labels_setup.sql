-- video_broll_labels_setup.sql
-- FEATURE: Reel Spinner cannot propose a name for a cutaway from what is on screen (the Label box in the Editor stays empty and shows "Cutaway N") until this is run.
-- RUN AFTER docs/SQL/video_studio_setup.sql
-- Task SC-996.
--
-- One row per STRETCH OF A RECORDING a name was proposed for: the recording
-- and the whole second of it the still was taken at. Keyed that way, not by
-- row of an edit, so the same stretch used twice (or in two edits) is read
-- and paid for once.
--
-- state:
--   read     the AI read words off the picture; `label` holds them
--   nothing  it looked and nothing on screen was readable; `label` is empty.
--            Stored so the Mac Mini does not look again on every save.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). project_id is text, never uuid.
-- RLS on, no policies, matching every table since the 2026-08-17 lockdown.
-- Idempotent: running the file twice changes nothing.

create table if not exists public.video_broll_labels (
  id             uuid primary key default gen_random_uuid(),
  project_id     text not null,
  owner_user_id  text,
  source_id      uuid not null references public.video_sources (id) on delete cascade,
  at_s           integer not null check (at_s >= 0),
  state          text not null check (state in ('read', 'nothing')),
  label          text not null default '',
  model          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (project_id, source_id, at_s)
);

create index if not exists video_broll_labels_project_idx
  on public.video_broll_labels (project_id, source_id);

alter table public.video_broll_labels enable row level security;
