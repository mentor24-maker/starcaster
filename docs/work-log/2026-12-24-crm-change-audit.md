## 2026-12-24 — Record contact edits in a CRM change history

When someone on your team edits a contact, the CRM now writes down what changed: which field, the old value, the new value, who did it (their sign-in email) and when. Those lines show on the contact's timeline, for example `Changed Phone from "555-1234" to "555-9999"`.

Only real changes are recorded. Saving a contact with nothing different adds nothing, and three changed fields in one save add three lines. Imports, form submissions and merges are not recorded, only edits made by a signed-in user.

The history is kept in a new table, `crm_changes`, which needs one SQL file run on production (`docs/SQL/crm_changes.sql`). Until it is run, nothing is recorded and the timeline simply shows no changes. If writing a change ever fails, the contact still saves and the server log says why. Deleting a contact deletes its history, and merging two contacts carries it over to the one that is kept. Deals and follow-ups come in the next ticket (SC-1165).
