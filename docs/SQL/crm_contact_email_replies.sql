-- crm_contact_email_replies.sql
-- RUN AFTER docs/SQL/crm_contact_emails.sql
-- FEATURE: CRM email replies — without these columns a contact's reply to a CRM email cannot be matched to the email, so it will not appear on their timeline or be passed on to your inbox. Leave the CRM_REPLY_DOMAIN setting empty until this has run.
--
-- SC-1163 (slice 3 of 3): each CRM email may carry its own Reply address on the
-- reply domain, `r-<reply_key>@<domain>`. reply_key is the random part;
-- reply_to_email is the staff member who sent the email, so the reply can be
-- passed on to them. Both are empty for emails sent without a reply address.
-- Idempotent.

alter table public.crm_contact_emails add column if not exists reply_key text;
alter table public.crm_contact_emails add column if not exists reply_to_email text;

create unique index if not exists uq_crm_contact_emails_reply_key
  on public.crm_contact_emails (reply_key) where reply_key is not null;
