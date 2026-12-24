-- crm_changes.sql
-- FEATURE: CRM change history — without this table, edits to a contact are not recorded and the contact timeline cannot show who changed a field, from what, to what.
--
-- SC-1157 (slice 1 of 2): one row per field that changed on a CRM record. Slice 1
-- records contacts; the same table takes deals and follow-ups later (SC-1165),
-- which is why the record kind and id are columns. The contact the change shows
-- under is named by id (landmine 19), as plain text because crm_contacts ids are text.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). RLS on, no policies: all access
-- is the Node server with the service key. Idempotent.

create table if not exists public.crm_changes (
  id              text primary key,
  project_id      text not null,
  owner_user_id   text,
  crm_contact_id  text not null,
  -- contact | deal | task
  record_kind     text not null default 'contact'
                  check (record_kind in ('contact', 'deal', 'task')),
  record_id       text not null default '',
  -- what happened: updated (a field changed: `field` is its name, with old and new value)
  -- or removed (a sales-board card) / added / reopened / deleted (a follow-up), where
  -- `field` holds the whole sentence the timeline shows and old/new are empty
  action          text not null default 'updated',
  field           text not null default '',
  old_value       text not null default '',
  new_value       text not null default '',
  created_by      text not null default '',
  created_at      timestamptz not null default now()
);

create index if not exists idx_crm_changes_contact
  on public.crm_changes (project_id, crm_contact_id, created_at desc);

alter table public.crm_changes enable row level security;
