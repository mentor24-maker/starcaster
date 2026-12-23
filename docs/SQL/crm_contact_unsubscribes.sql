-- crm_contact_unsubscribes.sql
-- FEATURE: CRM email — without this table the CRM cannot send an email to a contact, because it has nowhere to remember who asked to stop receiving them.
--
-- SC-1143 (CRM overhaul 5 of 7): one row per email address that has unsubscribed
-- from a project's emails. Keyed by ADDRESS, not by contact id, on purpose: deleting
-- and re-adding a contact must not start emailing someone who said stop.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). RLS on, no policies: all access is
-- the Node server with the service key. Idempotent.

create table if not exists public.crm_contact_unsubscribes (
  id              text primary key,
  project_id      text not null,
  owner_user_id   text,
  email           text not null,
  crm_contact_id  text not null default '',
  -- link | staff
  source          text not null default 'link',
  created_at      timestamptz not null default now()
);

create unique index if not exists uq_crm_contact_unsubscribes_email
  on public.crm_contact_unsubscribes (project_id, email);

alter table public.crm_contact_unsubscribes enable row level security;
