-- crm_tasks.sql
-- FEATURE: CRM follow-up tasks — without these tables the Follow-ups screen says "not set up on this site" and nobody can be reminded to call a lead back.
--
-- SC-1142 (CRM overhaul 4 of 7). Two tables:
--   crm_tasks          one row per follow-up ("Call Maria back Tuesday"): a contact, a due date, who it is for
--   crm_task_settings  per CRM list: should a booking add a follow-up task by itself, and how many days later
-- (A form's own "add a follow-up" choice lives in the form's handling, which needs no table.)
-- A task names its contact by id (landmine 19), as plain text because crm_contacts ids are text.
--
-- BOTH tenant columns on every table (CLAUDE.md landmine 12). RLS on, no
-- policies: all access is the Node server with the service key. Idempotent.

create table if not exists public.crm_tasks (
  id              text primary key,
  project_id      text not null,
  owner_user_id   text,
  crm_config_id   text not null,
  crm_contact_id  text not null,
  title           text not null default '',
  -- A calendar day, not a moment: "due Tuesday" means the whole of Tuesday.
  due_date        date not null,
  -- Who it is for: an email address or a name, as typed. Blank = nobody in particular.
  assigned_to     text not null default '',
  -- open | done
  status          text not null default 'open' check (status in ('open', 'done')),
  completed_at    timestamptz,
  completed_by    text not null default '',
  -- Why it exists: by hand, or "the form ..." / "a booking" when it was added automatically.
  source          text not null default '',
  created_by      text not null default '',
  created_at      timestamptz not null default now()
);

create index if not exists idx_crm_tasks_config
  on public.crm_tasks (project_id, crm_config_id, status, due_date);
create index if not exists idx_crm_tasks_contact
  on public.crm_tasks (project_id, crm_contact_id);

create table if not exists public.crm_task_settings (
  id                       text primary key,
  project_id               text not null,
  owner_user_id            text,
  crm_config_id            text not null,
  -- 0 = a booking adds no task. Otherwise the task falls due this many days after the meeting.
  booking_follow_up_days   integer not null default 0 check (booking_follow_up_days between 0 and 60),
  updated_at               timestamptz not null default now()
);

create index if not exists idx_crm_task_settings_config
  on public.crm_task_settings (project_id, crm_config_id);

alter table public.crm_tasks         enable row level security;
alter table public.crm_task_settings enable row level security;
