## 2026-12-23 — Record email opens on the CRM contact timeline

A contact's timeline now says "Email opened" when they open an email sent from the CRM. It shows the subject, the time of the first open and, if there were several, how many. The line also says an open is a hint, not proof, because some mail programs open every email on their own and others block the tracking picture.

Resend (the mail provider) reports each open to the webhook we already have. The handler finds the sent email by Resend's id, stamps the first open and adds one to the count. If Resend sends the same report twice, it is counted once. An open for an email the CRM did not send, such as a booking email, is answered "fine" and changes nothing.

Two new columns need one SQL file run (`docs/SQL/crm_contact_email_opens.sql`). Until it is, the timeline loads as before and delivered and bounced lines still show. Resend's open tracking must also be switched on for the sending domain; an agent session does that after the merge.
