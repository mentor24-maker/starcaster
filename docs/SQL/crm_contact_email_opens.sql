-- crm_contact_email_opens.sql
-- RUN AFTER docs/SQL/crm_contact_emails.sql
-- FEATURE: CRM email opens — without these columns a contact's timeline cannot show that they opened an email; delivered and bounced lines keep working.
--
-- SC-1162 (slice 2 of 3): when an email was first opened and how many times.
-- open_event_ids holds the webhook delivery ids already counted, so Resend
-- re-sending the same delivery is not counted twice. Idempotent.

alter table public.crm_contact_emails add column if not exists first_opened_at timestamptz;
alter table public.crm_contact_emails add column if not exists open_count integer not null default 0;
alter table public.crm_contact_emails add column if not exists open_event_ids text[] not null default '{}';
