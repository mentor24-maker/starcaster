## 2026-12-25 — Emptying a box on a contact and saving removes the old value

On Contacts, if you emptied a box such as Phone or Company and saved, the screen said "Contact updated" but the old value came back after a reload. The page left blank boxes out of what it sent, and the server ignored blanks too, so nobody could remove a wrong phone number, only replace it.

Now the edit form tells the server which boxes were emptied (only boxes that had a value and are on the form), and the server clears exactly those. A blank text or a missing box still changes nothing, and fields the form does not show cannot be wiped this way. Email already worked this way (SC-1168); this extends it to the rest. A person's details are shared between projects, so clearing one clears it everywhere that person appears.

Review follow-up: emptying every identifying box (first name, last name, company, email) in one save is now refused, both on the edit form and on the server, with the same sentence the add and clone forms use. Editing a contact that was opened by id (not in the list) now also clears emptied boxes.
