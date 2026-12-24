-- reel_spinner_tables_drop.sql
-- FEATURE: nothing breaks without it. It permanently deletes the old copy of Reel Spinner's
-- recordings data from StarCaster; Reel Spinner keeps its own copy in its own database.
--
-- SC-1154. Reel Spinner's code left StarCaster in #1321 and the notes switch in
-- #1323. On Dec 23, 2026 every row id in these 16 tables was found in Reel
-- Spinner's own database; the counts are on the ticket.
--
-- Safe to run twice. There is no CASCADE: if anything outside this list depends
-- on one of these tables, Postgres refuses and the whole file changes nothing.
-- Reel Spinner's rows in observe_usage_logs (AI spending history) stay.

begin;

-- Tables that point at others go first.
drop table if exists public.video_hand_edit_renders;
drop table if exists public.video_hand_edit_versions;
drop table if exists public.video_hand_edits;
drop table if exists public.video_edit_sound_requests;
drop table if exists public.video_edit_start_requests;
drop table if exists public.video_edits;
drop table if exists public.video_broll_labels;
drop table if exists public.video_audio_pairs;
drop table if exists public.video_moments;
drop table if exists public.video_cut_marks;
drop table if exists public.video_transcripts;
drop table if exists public.video_sources;
drop table if exists public.video_sessions;
drop table if exists public.teleprompter_scripts;
drop table if exists public.video_studio_ai_pause;
drop table if exists public.video_studio_step_requests;

-- The old "used by Reel Spinner" switch on context notes. The notes stay.
alter table if exists public.context_entries drop column if exists used_by;

commit;

-- Ask Supabase's API to forget the deleted tables straight away.
notify pgrst, 'reload schema';
