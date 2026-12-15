## 2026-12-15 — Show the real reason when publishing fails instead of always saying to run a SQL file

When publishing could not save pages, the editor always said "run the setup SQL file", whatever had actually gone wrong. A timeout, a Supabase outage or running out of database capacity all read as a missing table, so people went looking for a file that was already applied.

Now that message appears only when the database says the table really does not exist. Any other failure says what the database answered, for example "Could not write the published pages: the database answered 503: …", with its real status kept. The missing-table check that the blog store already had moved to one shared helper (`lib/missingTable.js`) that both stores use. A new test drives the real publish with the database faked: a missing table, a 503 and a timeout. Undoing the fix makes the 503 and timeout tests fail.
