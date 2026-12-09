-- FEATURE: The Pause AI switch on Reel Spinner's Footage screen has nowhere to live, so the Studio worker treats AI as paused and spends nothing
-- RUN AFTER docs/SQL/video_studio_setup.sql
--
-- video_studio_ai_pause.sql
-- One row per project holding Reel Spinner's Pause AI switch (SC-965).
-- The Studio worker on the Mac Mini reads it on every tick; the Footage screen
-- writes it. Stored here rather than in Doppler because a Doppler change needs
-- a worker restart and this must act within one tick.
--
-- If this file has not been run, the worker cannot read the switch and counts
-- AI as PAUSED (fails safe): no paid call is made until the table exists.
--
-- Both tenant columns (CLAUDE.md landmine 12). project_id is text (DOCTRINE 5.13).
-- RLS on, no policies: all access is through the Node server's service key.
-- Idempotent: running it twice changes nothing.

create table if not exists public.video_studio_ai_pause (
  id                uuid primary key default gen_random_uuid(),
  project_id        text not null,
  owner_user_id     text,
  -- true = no moments scoring, re-cut or YouTube text calls are made.
  ai_paused         boolean not null default false,
  paused_at         timestamptz,
  paused_by         text,
  -- The worker's own count of jobs held back by the switch, and when it counted.
  waiting_jobs      integer not null default 0,
  waiting_seen_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index if not exists idx_video_studio_ai_pause_project
  on public.video_studio_ai_pause (project_id);

create or replace function public.video_studio_ai_pause_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists video_studio_ai_pause_touch_updated_at on public.video_studio_ai_pause;
create trigger video_studio_ai_pause_touch_updated_at
  before update on public.video_studio_ai_pause
  for each row execute function public.video_studio_ai_pause_touch_updated_at();

alter table public.video_studio_ai_pause enable row level security;
