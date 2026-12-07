## 2026-12-07 — Text Dane when SQL starts waiting (#1147)

Some changes need a database file run by hand on the live database. The check
that spots an unrun file only rewrote a quiet ticket, so seven files waited
until the weekly report listed them.

Now, the first time a file starts waiting, the check sends one message marked
`ALARM:`, which the tracker turns into a text: the file, what breaks without
it, and a link to "SQL waiting for you". It does not repeat for the same file.

The text needs a phone number on the StarCaster project in the tracker. None
was set when this was built.
