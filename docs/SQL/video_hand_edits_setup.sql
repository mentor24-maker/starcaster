-- FEATURE: The video editor cannot save or open a hand-made edit, so a timeline Dane builds is lost
-- RUN AFTER docs/SQL/video_studio_setup.sql
--
-- video_hand_edits_setup.sql
-- Edits made by hand in the video editor. Task SC-966 (video editor, 1 of 6).
--
--   video_hand_edits           one row per edit, as it stands now
--   video_hand_edit_versions   a copy of every save, with when it was saved
--
-- Every row is a list of DECISIONS (which recording, in, out, order, text),
-- never a rendered file. The shape of `items` is in docs/STUDIO.md and checked
-- by lib/handEditList.js. The store is lib/videoHandEditsStore.js.
--
-- Why not video_edits: each of its rows belongs to ONE recording, and its
-- statuses are Reel Spinner's review-and-upload steps. See docs/STUDIO.md.
--
-- The history is written by the database itself (the trigger below), in the
-- same write as the save, so a save cannot land without its copy.
--
-- BOTH tenant columns on both tables (CLAUDE.md landmine 12). project_id is
-- text. RLS on, no policies. Safe to run twice.

create table if not exists public.video_hand_edits (
  id              uuid primary key default gen_random_uuid(),
  project_id      text not null,
  owner_user_id   text,
  name            text not null,
  -- Which version of the list format `items` is written in.
  format_version  integer not null default 1,
  items           jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_video_hand_edits_project_updated
  on public.video_hand_edits (project_id, updated_at);

create table if not exists public.video_hand_edit_versions (
  id              uuid primary key default gen_random_uuid(),
  project_id      text not null,
  owner_user_id   text,
  edit_id         uuid not null references public.video_hand_edits (id) on delete cascade,
  name            text not null,
  format_version  integer not null,
  items           jsonb not null,
  saved_at        timestamptz not null default now()
);

create index if not exists idx_video_hand_edit_versions_edit
  on public.video_hand_edit_versions (project_id, edit_id, saved_at);

create or replace function public.video_hand_edits_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists video_hand_edits_touch_updated_at on public.video_hand_edits;
create trigger video_hand_edits_touch_updated_at
  before update on public.video_hand_edits
  for each row execute function public.video_hand_edits_touch_updated_at();

create or replace function public.video_hand_edits_keep_version()
returns trigger language plpgsql as $$
begin
  insert into public.video_hand_edit_versions
    (project_id, owner_user_id, edit_id, name, format_version, items, saved_at)
  values
    (new.project_id, new.owner_user_id, new.id, new.name, new.format_version, new.items, new.updated_at);
  return new;
end;
$$;

drop trigger if exists video_hand_edits_keep_version on public.video_hand_edits;
create trigger video_hand_edits_keep_version
  after insert or update on public.video_hand_edits
  for each row execute function public.video_hand_edits_keep_version();

alter table public.video_hand_edits enable row level security;
alter table public.video_hand_edit_versions enable row level security;
