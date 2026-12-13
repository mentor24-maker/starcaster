-- FEATURE: Sending a hand-made edit's Export to YouTube (Private) cannot be asked for or recorded, so the Editor's Send to YouTube button has nothing to save to
-- RUN AFTER docs/SQL/video_hand_edit_renders_setup.sql
--
-- video_hand_edit_youtube_setup.sql
-- Task SC-1000 (hand-made edit to YouTube, 1 of 2).
--
-- Adds to video_hand_edit_renders, used on the EXPORT row only:
--
--   youtube_status       none | requested | uploading | on_youtube | failed
--   youtube_title        what Dane typed
--   youtube_description  what Dane typed (the music credit is added by code)
--   youtube_tags         the tags Dane typed
--   youtube_video_id     YouTube's id for the video, once it is there
--   youtube_message      why it failed, or where it has got to
--
-- The website writes `requested`; the Mac Mini does the rest, as with renders.
-- Nothing is dropped or changed. Safe to run twice.

alter table public.video_hand_edit_renders
  add column if not exists youtube_status text not null default 'none'
    check (youtube_status in ('none', 'requested', 'uploading', 'on_youtube', 'failed'));
alter table public.video_hand_edit_renders
  add column if not exists youtube_title text not null default '';
alter table public.video_hand_edit_renders
  add column if not exists youtube_description text not null default '';
alter table public.video_hand_edit_renders
  add column if not exists youtube_tags text[] not null default '{}';
alter table public.video_hand_edit_renders
  add column if not exists youtube_video_id text not null default '';
alter table public.video_hand_edit_renders
  add column if not exists youtube_message text not null default '';
