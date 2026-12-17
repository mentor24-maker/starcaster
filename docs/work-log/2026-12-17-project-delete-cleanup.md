## 2026-12-17 — Deleting a project now clears everything it owns

When a project was deleted with "also delete project data" ticked, only some of
its records were removed. Blog posts, events, contacts, forms, bookings and
several other kinds stayed in the database, and the project's email addresses
kept forwarding mail and could not be reused.

Now one list (`lib/projectOwnedTables.js`) names every kind of record a project
owns, and deletion works through all of it. A test reads the database
definitions and fails if a new kind of record is added without being put on that
list as "delete" or "kept on purpose, with a reason". Email addresses are
removed with the project, and the inbound mail handler ignores an address whose
project no longer exists. The answer to a delete now says how many kinds of
record were cleared and what was deliberately kept.
