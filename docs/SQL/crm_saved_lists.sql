-- crm_saved_lists.sql
-- FEATURE: CRM saved lists — without this table the Find screen can search and filter contacts but cannot save a filter as a list that updates itself.
--
-- SC-1144 (CRM overhaul 6 of 7). One table:
--   crm_saved_lists  one row per saved list: a name and the FILTER (not the people).
-- A list stores the rule, not who matched, so it re-reads the contacts every
-- time it is opened and stays current as people are added, tagged or booked.
-- It names its CRM by id (landmine 19).
--
-- BOTH tenant columns (CLAUDE.md landmine 12). RLS on, no policies: all access
-- is the Node server with the service key. Idempotent.

create table if not exists public.crm_saved_lists (
  id             text primary key,
  project_id     text not null,
  owner_user_id  text,
  crm_config_id  text not null,
  name           text not null,
  -- { search, match: 'all' | 'any', rules: [ { field, op, value } ] }
  filter         jsonb not null default '{}'::jsonb,
  created_by     text not null default '',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists idx_crm_saved_lists_config
  on public.crm_saved_lists (project_id, crm_config_id, name);

alter table public.crm_saved_lists enable row level security;
