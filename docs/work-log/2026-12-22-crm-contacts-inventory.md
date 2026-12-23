## 2026-12-22 — CRM overhaul 1 of 7: contact inventory, slice A

StarCaster keeps people in two separate lists: the CRM's own list (fed by
lead-capture forms and bookings) and the older Contacts list (which owns
segments and campaigns). Before anyone merges them, we needed to know what
touches each one. This adds a read-only report, `npm run crm:inventory`, that
lists every file that reads either list and, per client site, how many people
each holds and how many are the same person (same e-mail) in both. It changes
no data. A tested safeguard makes it say "cannot count" instead of "0" when the
database login cannot actually see a table. The written map is in
`docs/CRM_CONTACTS_INVENTORY.md`. The real production numbers still need one
run by a hand-run session.
