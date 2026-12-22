-- activity_items_setup.sql
-- FEATURE: CRM › Activity list — without these tables the scroll-and-tag list of videos watched, sites visited, bookmarks and flagged profiles has nowhere to keep its items or its tags.
--
-- SC-1133 slice 1: the places a project keeps activity items (videos watched,
-- sites visited, bookmarks, flagged social profiles) and a real tag list for
-- them. Tables only: no store, routes or screen yet, and no data loaded.
--
-- Checked before writing: activity_log is the app's own audit log (actor,
-- action, entity); acquire_youtube_videos is Acquire's research store;
-- asset_tags tags media assets only. None holds a person's browsing or watch
-- history, so these are new.
--
-- BOTH tenant columns on every table (CLAUDE.md landmine 12): lib/projectScope.js
-- probes for project_id AND owner_user_id together. project_id is text, never uuid.
-- RLS on, no policies: all access is the Node server with the service key.
-- Idempotent: running it twice changes nothing.

create table if not exists public.activity_items (
  id              uuid primary key default gen_random_uuid(),
  project_id      text not null,
  owner_user_id   text,

  -- video | site | bookmark | profile
  kind            text not null check (kind in ('video', 'site', 'bookmark', 'profile')),
  url             text not null,
  title           text not null default '',
  -- Where it was captured: "chrome:<account>", "youtube", "bookmarks", ...
  source          text not null default '',

  -- For videos: the channel it came from.
  channel_name    text not null default '',
  channel_url     text not null default '',

  notes           text not null default '',

  -- For a flagged profile: the record it points at, BY ID (landmine 19).
  -- Kept as plain ids, not foreign keys, so either kind can sit in one column pair.
  linked_social_contact_id uuid,
  linked_crm_contact_id    text,

  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- One row per project + URL, so a repeat capture is an update, not a duplicate.
create unique index if not exists idx_activity_items_project_url
  on public.activity_items (project_id, url);

-- The screen's filters: by kind newest first, and everything newest first.
create index if not exists idx_activity_items_project_kind_last_seen
  on public.activity_items (project_id, kind, last_seen_at desc);

create index if not exists idx_activity_items_project_last_seen
  on public.activity_items (project_id, last_seen_at desc);

-- The tag registry, modelled on asset_tags: unique per project, case-insensitive.
create table if not exists public.activity_tags (
  id             uuid primary key default gen_random_uuid(),
  project_id     text not null,
  owner_user_id  text,
  tag            text not null,
  created_at     timestamptz not null default now()
);

create unique index if not exists idx_activity_tags_project_tag
  on public.activity_tags (project_id, lower(tag));

-- Which tag is on which item. Deleting an item or a tag removes its pairings.
create table if not exists public.activity_item_tags (
  id             uuid primary key default gen_random_uuid(),
  project_id     text not null,
  owner_user_id  text,
  item_id        uuid not null references public.activity_items (id) on delete cascade,
  tag_id         uuid not null references public.activity_tags (id) on delete cascade,
  created_at     timestamptz not null default now()
);

create unique index if not exists idx_activity_item_tags_pair
  on public.activity_item_tags (item_id, tag_id);

create index if not exists idx_activity_item_tags_project_tag
  on public.activity_item_tags (project_id, tag_id);

alter table public.activity_items enable row level security;
alter table public.activity_tags enable row level security;
alter table public.activity_item_tags enable row level security;
