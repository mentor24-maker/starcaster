-- crm_contact_notes.sql
-- FEATURE: CRM contact timeline — without this table a contact's history still shows forms, bookings and activity items, but notes, calls and emails typed by hand cannot be saved.
--
-- SC-1140 (CRM overhaul 2 of 7): one row per hand-typed entry on a contact's
-- timeline: a note, a call, or an email logged by hand. The contact is named by
-- id (landmine 19), as plain text because crm_contacts ids are text.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). RLS on, no policies: all access
-- is the Node server with the service key. Idempotent.

create table if not exists public.crm_contact_notes (
  id              text primary key,
  project_id      text not null,
  owner_user_id   text,
  crm_contact_id  text not null,
  -- note | call | email_sent | email_received
  kind            text not null default 'note'
                  check (kind in ('note', 'call', 'email_sent', 'email_received')),
  body            text not null default '',
  -- When it happened (may be earlier than when it was typed).
  occurred_at     timestamptz not null default now(),
  created_by      text not null default '',
  created_at      timestamptz not null default now()
);

create index if not exists idx_crm_contact_notes_contact
  on public.crm_contact_notes (project_id, crm_contact_id, occurred_at desc);

alter table public.crm_contact_notes enable row level security;
