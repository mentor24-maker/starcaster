-- FEATURE: The Trimming choice (Gentle / Normal / Tight) on Reel Spinner's Footage screen cannot be saved, so every recording is cut the Normal way
-- RUN AFTER docs/SQL/video_studio_ai_pause.sql
--
-- video_studio_trim_strength.sql
-- How hard Reel Spinner trims silences and "um"s (SC-986): one word per project
-- on the same row as the Pause AI switch. The Studio worker reads it when it
-- makes a recording's cut marks. Empty or missing means 'normal', the numbers
-- Reel Spinner has always used.
--
-- Until this is run the screen says the choice could not be read and the worker
-- cuts with Normal; nothing else changes, and no paid call depends on it.
-- Idempotent: running it twice changes nothing.

alter table public.video_studio_ai_pause
  add column if not exists trim_strength text not null default 'normal';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'video_studio_ai_pause_trim_strength_check'
  ) then
    alter table public.video_studio_ai_pause
      add constraint video_studio_ai_pause_trim_strength_check
      check (trim_strength in ('gentle', 'normal', 'tight'));
  end if;
end $$;
