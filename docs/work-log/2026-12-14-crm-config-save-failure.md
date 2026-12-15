## 2026-12-14 — Make CRM form settings report a failed save instead of answering success

When a client's CRM settings (which fields their contact list has) were saved,
changed or deleted and the database briefly refused, StarCaster wrote a file
the live site throws away and told the editor it worked. Now a refused write
shows a plain error ("The CRM settings could not be saved: ..."), a missing
table says which SQL file to run, and "not found" is only answered when the
list really is not there. A passing database hiccup is no longer remembered as
"the table is missing". Local development with no database still uses the file.
