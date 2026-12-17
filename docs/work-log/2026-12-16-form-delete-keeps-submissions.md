## 2026-12-16 — Deleting a contact form no longer strands the messages sent through it

A form's submissions can only be read through the form, so deleting a form that held messages left them in the database where nobody could open them. Delete is now refused while a form has any submissions, and the answer says how many. The Forms screen says the same before asking, and a count that cannot be read also refuses rather than assuming "none". A form with no submissions deletes as before.
