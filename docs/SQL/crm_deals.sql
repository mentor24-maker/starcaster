-- crm_deals.sql
-- FEATURE: CRM sales pipeline board — without these tables the board shows "not set up on this site" and no lead can be tracked from first contact to won or lost.
--
-- SC-1141 (CRM overhaul 3 of 7). Three tables:
--   crm_deal_stages  the board's columns, per CRM list (each site renames or adds its own)
--   crm_deals        one card per deal; one contact can have several deals
--   crm_deal_moves   every arrival and move, shown on the contact's timeline (SC-1140)
-- Contacts and stages are named by id (landmine 19), as plain text because
-- crm_contacts ids are text. A deal's stage is its id, never a copy of its name.
--
-- BOTH tenant columns on every table (CLAUDE.md landmine 12). RLS on, no
-- policies: all access is the Node server with the service key. Idempotent.

create table if not exists public.crm_deal_stages (
  id             text primary key,
  project_id     text not null,
  owner_user_id  text,
  crm_config_id  text not null,
  name           text not null default '',
  position       integer not null default 0,
  -- open | won | lost
  outcome        text not null default 'open' check (outcome in ('open', 'won', 'lost')),
  created_at     timestamptz not null default now()
);

create index if not exists idx_crm_deal_stages_config
  on public.crm_deal_stages (project_id, crm_config_id, position);

create table if not exists public.crm_deals (
  id              text primary key,
  project_id      text not null,
  owner_user_id   text,
  crm_config_id   text not null,
  crm_contact_id  text not null,
  stage_id        text not null,
  title           text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_crm_deals_config
  on public.crm_deals (project_id, crm_config_id, stage_id);
create index if not exists idx_crm_deals_contact
  on public.crm_deals (project_id, crm_contact_id);

create table if not exists public.crm_deal_moves (
  id              text primary key,
  project_id      text not null,
  owner_user_id   text,
  deal_id         text not null,
  crm_contact_id  text not null,
  -- The stage names as they were at the time: history is a fact, a later rename does not rewrite it.
  from_stage_name text not null default '',
  to_stage_name   text not null default '',
  -- Why the card arrived: a form, a booking, or by hand. Free text, short.
  note            text not null default '',
  created_by      text not null default '',
  created_at      timestamptz not null default now()
);

create index if not exists idx_crm_deal_moves_contact
  on public.crm_deal_moves (project_id, crm_contact_id, created_at desc);

alter table public.crm_deal_stages enable row level security;
alter table public.crm_deals       enable row level security;
alter table public.crm_deal_moves  enable row level security;
