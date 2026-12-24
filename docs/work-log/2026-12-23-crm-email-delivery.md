## 2026-12-23 — Show delivered and bounced emails on a contact's timeline

Until now, when the CRM emailed a contact, StarCaster forgot the email the moment it went out: it never learned whether the email arrived or came back. Now every email sent from a contact's Send email box is remembered with the id the mail provider (Resend) gave it. When Resend reports that the email was delivered or bounced, the contact's History says "Email delivered" or "Email bounced", and a bounce gives the reason in plain words.

If an address bounced, a line above the Send button says so, with the date and reason. It is a warning only: sending is not blocked. The warning follows the email address, not the contact, so deleting and re-adding the contact does not lose it, and a later delivered email to the same address clears it.

A site whose database does not have the new table yet keeps working: emails still send, the History still loads, and the send says its delivery record was not kept. The new table needs `docs/SQL/crm_contact_emails.sql` run, and Resend's webhook needs `email.delivered` and `email.bounced` switched on. This is slice 1 of 3; opens and replies come next.
