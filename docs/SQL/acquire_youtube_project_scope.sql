-- acquire_youtube_project_scope.sql
-- FEATURE: Acquire > Youtube shows only the current project's videos, topics and comments (today every project sees the same ones), and Activity gets the columns the YouTube Feed needs to remember what was watched, bookmarked and sent.
-- RUN AFTER docs/SQL/activity_items_setup.sql
--
-- Idempotent: running it twice changes nothing.
--
-- What it does, in order:
--   1. Adds project_id and owner_user_id to the five Acquire YouTube tables.
--   2. Gives EVERY existing row to the Dane of Earth project (slug 'dane-of-earth').
--      Production runs STRICT_PROJECT_SCOPE, so a row left with a blank project_id
--      would disappear from every screen; nothing is deleted or changed otherwise.
--   3. Makes "one video / one topic / one comment" mean one PER PROJECT, so a second
--      project can save the same video without taking the first project's row.
--   4. Adds the Feed's three columns to activity_items (video_id, saved_at, feed_status).
--
-- The application code works both before and after this file is run.

begin;

-- 1. Tenant columns ------------------------------------------------------------

alter table public.acquire_youtube_videos
  add column if not exists project_id text null,
  add column if not exists owner_user_id text null;
alter table public.acquire_youtube_details
  add column if not exists project_id text null,
  add column if not exists owner_user_id text null;
alter table public.acquire_youtube_comments
  add column if not exists project_id text null,
  add column if not exists owner_user_id text null;
alter table public.acquire_youtube_topics
  add column if not exists project_id text null,
  add column if not exists owner_user_id text null;
alter table public.acquire_youtube_comment_records
  add column if not exists project_id text null,
  add column if not exists owner_user_id text null;

create index if not exists idx_acquire_youtube_videos_project_id on public.acquire_youtube_videos (project_id);
create index if not exists idx_acquire_youtube_details_project_id on public.acquire_youtube_details (project_id);
create index if not exists idx_acquire_youtube_comments_project_id on public.acquire_youtube_comments (project_id);
create index if not exists idx_acquire_youtube_topics_project_id on public.acquire_youtube_topics (project_id);
create index if not exists idx_acquire_youtube_comment_records_project_id on public.acquire_youtube_comment_records (project_id);

-- 2. Backfill: every existing row goes to Dane of Earth ------------------------
-- Only rows with a blank project_id are touched, so a second run changes nothing.
-- If the project does not exist (a fresh database) the subselect is null and the
-- rows are left as they are.

update public.acquire_youtube_videos
   set project_id = (select id from public.app_projects where slug = 'dane-of-earth'),
       owner_user_id = coalesce(owner_user_id, (select created_by_user_id from public.app_projects where slug = 'dane-of-earth'))
 where (project_id is null or project_id = '')
   and exists (select 1 from public.app_projects where slug = 'dane-of-earth');

update public.acquire_youtube_details
   set project_id = (select id from public.app_projects where slug = 'dane-of-earth'),
       owner_user_id = coalesce(owner_user_id, (select created_by_user_id from public.app_projects where slug = 'dane-of-earth'))
 where (project_id is null or project_id = '')
   and exists (select 1 from public.app_projects where slug = 'dane-of-earth');

update public.acquire_youtube_comments
   set project_id = (select id from public.app_projects where slug = 'dane-of-earth'),
       owner_user_id = coalesce(owner_user_id, (select created_by_user_id from public.app_projects where slug = 'dane-of-earth'))
 where (project_id is null or project_id = '')
   and exists (select 1 from public.app_projects where slug = 'dane-of-earth');

update public.acquire_youtube_topics
   set project_id = (select id from public.app_projects where slug = 'dane-of-earth'),
       owner_user_id = coalesce(owner_user_id, (select created_by_user_id from public.app_projects where slug = 'dane-of-earth'))
 where (project_id is null or project_id = '')
   and exists (select 1 from public.app_projects where slug = 'dane-of-earth');

update public.acquire_youtube_comment_records
   set project_id = (select id from public.app_projects where slug = 'dane-of-earth'),
       owner_user_id = coalesce(owner_user_id, (select created_by_user_id from public.app_projects where slug = 'dane-of-earth'))
 where (project_id is null or project_id = '')
   and exists (select 1 from public.app_projects where slug = 'dane-of-earth');

-- 3. Uniqueness per project ----------------------------------------------------
-- A video's id (ytvideo_<youtube id>), a topic's text and a comment's id were each
-- unique across the WHOLE table. Once rows belong to projects, that means a second
-- project saving the same video would overwrite the first project's row. Replace
-- each with a rule that includes the project. The old rules are found by what they
-- cover (their names differ between databases) and dropped only if still there.

do $$
declare
  c record;
begin
  -- videos: primary key (video_record_id) -> unique (project_id, video_record_id)
  for c in
    select conname from pg_constraint
     where conrelid = 'public.acquire_youtube_videos'::regclass and contype = 'p'
  loop
    execute format('alter table public.acquire_youtube_videos drop constraint %I', c.conname);
  end loop;

  -- comment records: primary key (comment_id) -> unique (project_id, comment_id)
  for c in
    select conname from pg_constraint
     where conrelid = 'public.acquire_youtube_comment_records'::regclass and contype = 'p'
  loop
    execute format('alter table public.acquire_youtube_comment_records drop constraint %I', c.conname);
  end loop;

  -- topics: unique (topic) -> unique (project_id, topic). The primary key (id) stays.
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any (con.conkey)
     where con.conrelid = 'public.acquire_youtube_topics'::regclass
       and con.contype = 'u'
       and array_length(con.conkey, 1) = 1
       and att.attname = 'topic'
  loop
    execute format('alter table public.acquire_youtube_topics drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.acquire_youtube_videos alter column video_record_id set not null;
alter table public.acquire_youtube_comment_records alter column comment_id set not null;

-- A real (non-partial) unique index is what the app's upsert names as its conflict target.
create unique index if not exists idx_acquire_youtube_videos_project_record
  on public.acquire_youtube_videos (project_id, video_record_id);
create unique index if not exists idx_acquire_youtube_comment_records_project_comment
  on public.acquire_youtube_comment_records (project_id, comment_id);
create unique index if not exists idx_acquire_youtube_topics_project_topic
  on public.acquire_youtube_topics (project_id, topic);

-- 4. YouTube Feed columns on Activity ------------------------------------------
--   video_id     the YouTube id, so a watched/bookmarked video matches an Acquire video
--   saved_at     when it was bookmarked; null means it was only watched
--   feed_status  where it is in the feed: new, sent, skipped or unavailable

alter table public.activity_items add column if not exists video_id text null;
alter table public.activity_items add column if not exists saved_at timestamptz null;
alter table public.activity_items
  add column if not exists feed_status text not null default 'new'
  check (feed_status in ('new', 'sent', 'skipped', 'unavailable'));

commit;
