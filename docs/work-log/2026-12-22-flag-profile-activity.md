## 2026-12-22 — Flag a social profile into the activity list (#PR)

Engage › DM list now has a **Flag** button on each person. Clicking it adds that
person's profile link to CRM › Activity list as a "profile" item, tied to the
person by id rather than by a copy of their name — so if the person is renamed in
the DM list, the activity list shows the new name. Flagging twice never makes a
second item; the button turns into "Flagged" (and stays that way after a reload).
A person with no profile link cannot be flagged, and the button says why.

Behind it, the activity store accepts a link to a social contact, refuses a link
to anyone who is not in the current project, and reads names back live. A new
read, `GET /api/activity-items/flagged-profiles`, lets the DM list know who is
already flagged. No new database table or column was needed: slice 1 already had
`linked_social_contact_id` and `linked_crm_contact_id`.

The CRM contacts screen is still vanilla JS in `public/js/` (frozen), so there is
no Flag button there; the link column for a CRM contact exists and is accepted,
ready for when that screen gets a React surface.
