-- crm_contact_emails.sql
-- FEATURE: CRM email delivery — without this table the CRM cannot tell a contact's timeline whether an email arrived or bounced, or warn that an address bounced.
--
-- SC-1155 (slice 1 of 3): one row per email sent from a contact's Send email box,
-- holding the id Resend (the mail provider) gave it, so Resend's later reports
-- ("delivered", "bounced") can be matched to it. Delivered and bounced times are
-- filled in by the webhook at /api/webhooks/resend/inbound.
--
-- The row is keyed by ADDRESS as well as contact: the bounce warning follows the
-- address, so deleting and re-adding a contact does not lose it.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). RLS on, no policies: all access is
-- the Node server with the service key. Idempotent.

create table if not exists public.crm_contact_emails (
  id               text primary key,
  project_id       text not null,
  owner_user_id    text,
  crm_contact_id   text not null default '',
  email            text not null,
  subject          text not null default '',
  -- Resend's id for the email; the webhook finds the row by it.
  resend_email_id  text not null,
  sent_at          timestamptz not null default now(),
  delivered_at     timestamptz,
  bounced_at       timestamptz,
  bounce_reason    text not null default '',
  created_at       timestamptz not null default now()
);

create unique index if not exists uq_crm_contact_emails_resend_id
  on public.crm_contact_emails (resend_email_id);
create index if not exists idx_crm_contact_emails_contact
  on public.crm_contact_emails (project_id, crm_contact_id);
create index if not exists idx_crm_contact_emails_address
  on public.crm_contact_emails (project_id, email);

alter table public.crm_contact_emails enable row level security;
