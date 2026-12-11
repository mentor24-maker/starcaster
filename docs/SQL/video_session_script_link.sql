-- FEATURE: a recording cannot be tied to the script it was read from
-- RUN AFTER docs/SQL/teleprompter_scripts_setup.sql
--
-- video_session_script_link.sql
-- Lets a recording session in Assets › Footage name the saved teleprompter
-- script it was read from. Task SC-985 (slice 2 of 2 from SC-984).
--
-- One recording session is one read of a script, so the link sits on
-- video_sessions: every camera and audio file in the session shares it.
--
-- The link is the script's ID, never a copy of its title (CLAUDE.md landmine
-- 19), so renaming the script shows everywhere and nothing goes stale. If the
-- script is deleted the column goes back to empty (on delete set null) and the
-- recording and its files are untouched.
--
-- One nullable column on an existing table; nothing that exists changes. Safe
-- to run twice.

alter table public.video_sessions
  add column if not exists script_id uuid
  references public.teleprompter_scripts (id) on delete set null;

create index if not exists idx_video_sessions_script
  on public.video_sessions (script_id);
