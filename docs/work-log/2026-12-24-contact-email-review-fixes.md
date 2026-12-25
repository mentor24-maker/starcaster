## 2026-12-24 — Editing a contact is blocked when it has no email address (review fixes)

Review of the first version sent back three things, now fixed:

- An empty Add Contact or Clone form saved a blank contact, because the email box being required was the only thing stopping it. The forms and the server now ask for at least a first name, last name, company or email, and say so plainly.
- Sending an empty request body to edit a contact gave a server error instead of a plain refusal. It is now refused as a bad request.
- Editing one cell on the Promo Leads screen could wipe the lead's saved email. The "clear the email" step now only happens when the Contacts edit form asks for it, and only when the contact had an address that was emptied.
