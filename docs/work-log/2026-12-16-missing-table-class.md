## 2026-12-16 — Events, blog categories and scheduled social posts now say so when a save fails (#1234)

Saving an event, a blog category or a scheduled social post could report "saved" when the database had refused it, and the item then did not exist. These stores now report the failure, so the person saving knows. Behind it is one shared check for "this table is missing", and a new automatic check that stops the old copied version from coming back. About thirty other stores still carry the old pattern; they are listed in one file and will be fixed in a follow-up.
