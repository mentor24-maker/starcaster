## 2026-12-14 — Stop a signed-in client from reading another client's CRM contacts by guessing its config id

A signed-in user who knew another client's CRM id could pull that client's whole contact list, and a contact could be deleted by its id from any project. The contacts list now checks the CRM belongs to the project you are working in and answers "not found" otherwise. Opening, editing and deleting a single contact do the same, and every contacts request with no project selected is refused instead of running unchecked.

Review round 3: older contacts saved with no project id show in the list, so they must also be deletable. Deleting a contact now proves ownership through the contact's own CRM, the same way the list does, instead of through the contact's project id.
