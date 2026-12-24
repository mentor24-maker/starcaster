## 2026-12-23 — Delete Reel Spinner's old tables from StarCaster's database

`docs/SQL/reel_spinner_tables_drop.sql` deletes the 16 tables Reel Spinner left behind and the old `used_by` column on context notes. Before it was written, every row id in those tables was checked against Reel Spinner's own database, and none was missing there. It has no `cascade`, so if anything else ever depends on one of the tables, it refuses and changes nothing.

`source_id` and `edit_id` were never columns on `observe_usage_logs`. They are labels inside its `metadata`, so there was nothing to drop; `lib/aiUsage.js` stops writing them and the existing spending history stays.

`npm run sql:unapplied` used to look only for things a file adds, so a file that only deletes would never have reached "SQL waiting for you". It now lists such a file until production no longer has what it deletes, and words it as a deletion.
