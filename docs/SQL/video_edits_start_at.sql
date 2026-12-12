-- FEATURE: The "Start at" box and "Re-cut from here" button on a rough cut waiting for review cannot save, so a rough cut that opens too early cannot be restarted from a later time
-- RUN AFTER docs/SQL/video_reel_spinner_setup.sql
--
-- video_edits_start_at.sql
-- SC-987. One row per full edit Dane asked to restart from a later time.
-- The website writes the row (start_s = what he typed); the Studio worker on
-- the Mac Mini reads rows with applied_at empty, trims the edit's kept ranges
-- to start at the nearest word edge, renders it again (no AI call), and fills
-- in applied_at and snapped_start_s, or error when it could not.
--
-- A separate table, not columns on video_edits, so that every existing read of
-- video_edits keeps working before this file is run. Until it is run the screen
-- says the start box could not be read and the worker skips it; nothing else
-- changes. Idempotent: running it twice changes nothing.
--
-- Both tenant columns (CLAUDE.md landmine 12). project_id is text.
-- RLS on, no policies: all access is through the Node server's service key.

create table if not exists public.video_edit_start_requests (
  id               uuid primary key default gen_random_uuid(),
  project_id       text not null,
  owner_user_id    text,
  edit_id          uuid not null references public.video_edits (id) on delete cascade,
  -- Seconds into the recording, as Dane typed it.
  start_s          numeric not null,
  requested_at     timestamptz not null default now(),
  -- Empty while the Mac Mini has not acted on it yet.
  applied_at       timestamptz,
  -- Where the cut really starts, after moving to a word edge.
  snapped_start_s  numeric,
  -- Why the Mac Mini could not do it, in words he can read.
  error            text,
  created_at       timestamptz not null default now()
);

create unique index if not exists idx_video_edit_start_requests_edit
  on public.video_edit_start_requests (project_id, edit_id);

create index if not exists idx_video_edit_start_requests_pending
  on public.video_edit_start_requests (project_id) where applied_at is null;

alter table public.video_edit_start_requests enable row level security;
