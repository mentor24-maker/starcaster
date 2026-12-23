## 2026-12-23 — CRM overhaul 5 of 7: email a contact from the CRM and log it

Open a contact in the CRM and you can now write an email to them right there, starting from one of three templates (Follow up, Thank you, Introduction). `{{firstName}}` is filled in from the contact. The email goes out through the same mail sender the rest of the app uses, and a line "Email sent" with the subject and message lands on the contact's history.

Every email ends with an Unsubscribe link. Opening the link shows a page with one button; only pressing it unsubscribes (mail scanners open links, so opening alone does nothing). The address is then kept on a list that belongs to the project and is keyed by the address, so deleting and re-adding the person does not start emailing them again. The CRM refuses to send to an unsubscribed address, and if the list cannot be read it sends nothing rather than guessing. The contact screen says why sending is off.

Needs one database file run once: `docs/SQL/crm_contact_unsubscribes.sql`.

Not in this slice: sending to a saved list (ticket 6 builds lists), saving your own templates, and showing replies from a connected Gmail. No campaign email sender exists in the app today, so there was nothing there to wire to the list yet; when one is built it must call `isUnsubscribed` in `lib/crmContactEmail.js`.
