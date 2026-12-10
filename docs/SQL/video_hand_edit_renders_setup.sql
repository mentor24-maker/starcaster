-- FEATURE: Preview and Export in the video editor do nothing, so a hand-made edit can never be turned into a video
-- RUN AFTER docs/SQL/video_hand_edits_setup.sql
--
-- video_hand_edit_renders_setup.sql
-- Task SC-975 (video editor, 3 of 6).
--
--   video_hand_edit_renders   one row per edit and kind (preview or export):
--                             where its render has got to
--
-- The website writes `requested`; the Mac Mini, which the website cannot reach,
-- looks once a minute and does the rest. Kept apart from video_hand_edits so a
-- status change is not a save: it adds nothing to the edit's history and does
-- not move its updated_at. The store is lib/videoHandEditsStore.js.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). project_id is text. RLS on, no
-- policies. Safe to run twice.

create table if not exists public.video_hand_edit_renders (
  id              uuid primary key default gen_random_uuid(),
  project_id      text not null,
  owner_user_id   text,
  edit_id         uuid not null references public.video_hand_edits (id) on delete cascade,
  kind            text not null check (kind in ('preview', 'export')),
  status          text not null default 'requested' check (status in ('requested', 'rendering', 'ready', 'failed')),
  requested_at    timestamptz not null default now(),
  -- A fingerprint of the edit's list as the render read it; '' until it starts.
  list_hash       text not null default '',
  drive_file_id   text not null default '',
  link            text not null default '',
  -- Why it failed, or why it is still waiting.
  message         text not null default ''
);

create unique index if not exists idx_video_hand_edit_renders_edit_kind
  on public.video_hand_edit_renders (edit_id, kind);

alter table public.video_hand_edit_renders enable row level security;
