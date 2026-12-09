-- FEATURE: Reel Spinner's Auto/Manual choice for each paid step (moments, re-cut, YouTube text) and its "Score moments" / "Re-cut now" / "Write YouTube text" buttons have nowhere to live, so the Studio worker treats every paid step as Manual and starts none
-- RUN AFTER docs/SQL/video_studio_ai_pause.sql
--
-- video_studio_step_modes.sql
-- SC-967. Two things, both idempotent (running it twice changes nothing):
--   1. Three mode columns on the existing one-row-per-project Pause AI row.
--      'auto' (the default) is how Reel Spinner behaves today. 'manual' means
--      the step starts only when its button is pressed on the Footage screen.
--   2. video_studio_step_requests: one row per button press, naming the step
--      and the recording (moments) or edit (re-cut, YouTube text). The Studio
--      worker on the Mac Mini reads these once a minute and queues the job,
--      stamps queued_at, and deletes the row only when the job is no longer
--      live (so the screen says "queued", not "waiting for you", meanwhile).
--      A second press is the same row, so it queues nothing new.
--
-- If this file has not been run, the worker cannot read the modes and counts
-- every paid step as MANUAL (fails safe, like the Pause AI switch).
--
-- Both tenant columns (CLAUDE.md landmine 12). project_id is text (DOCTRINE 5.13).
-- RLS on, no policies: all access is through the Node server's service key.

alter table public.video_studio_ai_pause
  add column if not exists moments_mode text not null default 'auto',
  add column if not exists recut_mode text not null default 'auto',
  add column if not exists youtube_copy_mode text not null default 'auto';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'video_studio_ai_pause_modes_valid') then
    alter table public.video_studio_ai_pause
      add constraint video_studio_ai_pause_modes_valid
      check (moments_mode in ('auto','manual') and recut_mode in ('auto','manual') and youtube_copy_mode in ('auto','manual'));
  end if;
end $$;

create table if not exists public.video_studio_step_requests (
  id             uuid primary key default gen_random_uuid(),
  project_id     text not null,
  owner_user_id  text,
  -- 'moments' (subject = recording id), 'recut' or 'youtube_copy' (subject = edit id)
  step           text not null check (step in ('moments','recut','youtube_copy')),
  subject_id     text not null,
  requested_at   timestamptz not null default now(),
  queued_at      timestamptz,
  created_at     timestamptz not null default now()
);

alter table public.video_studio_step_requests add column if not exists queued_at timestamptz;

create unique index if not exists idx_video_studio_step_requests_unique
  on public.video_studio_step_requests (project_id, step, subject_id);

alter table public.video_studio_step_requests enable row level security;
