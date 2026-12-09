-- FEATURE: changing Reel Spinner's daily AI spending limit on the Footage screen; until this runs the limit stays at the starting $1.00 or 20 calls a day
-- RUN AFTER docs/SQL/video_studio_ai_pause.sql
--
-- video_studio_daily_limit.sql
-- SC-968. Two columns on the existing one-row-per-project Pause AI row: the
-- most Reel Spinner may spend on AI in one Mountain-time day, in dollars and in
-- calls. Whichever is reached first stops the day. Idempotent.

alter table public.video_studio_ai_pause
  add column if not exists daily_limit_usd numeric(10,2) not null default 1.00,
  add column if not exists daily_limit_calls integer not null default 20;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'video_studio_ai_pause_limits_valid') then
    alter table public.video_studio_ai_pause
      add constraint video_studio_ai_pause_limits_valid
      check (daily_limit_usd >= 0 and daily_limit_calls >= 0);
  end if;
end $$;
