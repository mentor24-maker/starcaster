-- FEATURE: The "Re-cut with the cleaner sound" button on a rough cut waiting for review cannot save, so a rough cut made with the phone's sound before its Zoom partner was lined up cannot be redone with the Zoom sound
-- RUN AFTER docs/SQL/video_reel_spinner_setup.sql
--
-- video_edit_sound_requests.sql
-- SC-1002. One row per rough cut Dane asked to re-make with the sound its
-- recording's lined-up pair now chooses.
-- The website writes the row; the Studio worker on the Mac Mini reads rows with
-- applied_at empty, sets the edit's sound to the pair's chosen one, renders it
-- again with the SAME kept ranges (no AI call), and fills in applied_at and
-- sound_source_id, or error when it could not.
--
-- A separate table, not columns on video_edits, so every existing read of
-- video_edits keeps working before this file is run. Until it is run the card
-- says the button is off and the worker skips it. Idempotent.
--
-- Both tenant columns (CLAUDE.md landmine 12). project_id is text.
-- RLS on, no policies: all access is through the Node server's service key.

create table if not exists public.video_edit_sound_requests (
  id               uuid primary key default gen_random_uuid(),
  project_id       text not null,
  owner_user_id    text,
  edit_id          uuid not null references public.video_edits (id) on delete cascade,
  requested_at     timestamptz not null default now(),
  -- Empty while the Mac Mini has not acted on it yet.
  applied_at       timestamptz,
  -- The recording whose sound the new rough cut uses.
  sound_source_id  text,
  -- Why the Mac Mini could not do it, in words he can read.
  error            text,
  created_at       timestamptz not null default now()
);

create unique index if not exists idx_video_edit_sound_requests_edit
  on public.video_edit_sound_requests (project_id, edit_id);

create index if not exists idx_video_edit_sound_requests_pending
  on public.video_edit_sound_requests (project_id) where applied_at is null;

alter table public.video_edit_sound_requests enable row level security;
