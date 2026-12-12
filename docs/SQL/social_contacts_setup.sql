-- social_contacts_setup.sql
-- FEATURE: Engage › DM list — without this table the DM list screen cannot load or save anyone you import or tick.
--
-- SC-991: the people Dane is connected to on each platform (LinkedIn, X,
-- Bluesky, ...), loaded from the platform's export file, and whether he ticked
-- each one for a direct message. One row per person per platform per project.
--
-- BOTH tenant columns (CLAUDE.md landmine 12): lib/projectScope.js probes for
-- project_id AND owner_user_id together. project_id is text, never uuid.
-- `details` is empty for now; the later per-contact settings land there.
-- RLS on, no policies: all access is the Node server with the service key.
-- Idempotent: running it twice changes nothing.

create table if not exists public.social_contacts (
  id             uuid primary key default gen_random_uuid(),
  project_id     text not null,
  owner_user_id  text,

  platform       text not null,
  name           text not null default '',
  headline       text not null default '',
  profile_url    text not null default '',
  handle         text not null default '',
  -- The profile link when there is one, otherwise the handle, lowercased.
  -- One person per project + platform + this key.
  identity_key   text not null,

  selected       boolean not null default false,
  details        jsonb not null default '{}'::jsonb,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create unique index if not exists idx_social_contacts_project_platform_identity
  on public.social_contacts (project_id, platform, identity_key);

create index if not exists idx_social_contacts_project_selected
  on public.social_contacts (project_id, selected);

alter table public.social_contacts enable row level security;
