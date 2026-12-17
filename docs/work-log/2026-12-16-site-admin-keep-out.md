## 2026-12-16 — The agency's lists, campaigns and personas are closed to a client's site admin

A client's site admin signs in to their own site's admin area, and that sign-in works on an address unless the keep-out list in `lib/projectAdminApiAuth.js` names it. Three addresses that only agency screens use were missing from the list, and are on it now.

The list is written by hand, so a test now reads every address out of `routes/contacts.js` and fails if one is neither closed nor named as deliberately open.
