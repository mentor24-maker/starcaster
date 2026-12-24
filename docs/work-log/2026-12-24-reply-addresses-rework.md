## 2026-12-24 — Record email replies on the CRM contact timeline (review fixes)

Review of the reply-recording change found three problems, now fixed.

- **A reply could vanish.** The email used to go out with its special Reply address first, and the key that lets StarCaster recognise a reply was saved afterwards. If that save failed, the contact's reply matched nothing and was dropped. Now the key is saved before the email is sent. If the save fails, the email goes out with the staff member's own address as Reply, exactly as it did before this feature, so the reply still reaches their inbox. An email that fails to send gives its saved key back.
- **A failed lookup was mistaken for "no match".** A database timeout could be read as "no email carries this key", so a reply was set aside instead of being retried. Now only the database saying the column is missing counts as "no match"; any other failure tells Resend to try again.
- **The switch-on steps missed a record.** The forward to the staff member is sent from the reply address, so the reply domain must be set up in Resend for sending as well as receiving. The guide now says to add it with every record.
