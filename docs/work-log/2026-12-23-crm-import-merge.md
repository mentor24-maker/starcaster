## 2026-12-23 — CRM overhaul 7 of 7: import contacts from a spreadsheet and merge duplicates

The CRM has a new "Import & merge" tab. A new client can now fill their CRM from a spreadsheet instead of starting empty: choose the file, say which column is the email, name, phone and so on, and press Preview. The preview says how many people would be added, how many already-known people would have blanks filled in, and how many would be skipped, with the line number and the reason for each skip ("no email address on this line", "the same person as line 2"). Nothing is saved until Import is pressed, and afterwards the screen reports what really happened. Anyone already in the list is matched by email and only has empty fields filled; nothing they already have is overwritten.

The same tab lists people who look like the same person: the same email, the same phone number, or the same full name (a name-only match is labelled "maybe"). Pick the one to keep and press Merge. Every form they sent, booking, note, follow-up, pipeline move and unsubscribe moves onto the kept contact first, the move is read back, and only then is the duplicate removed. If any step fails the duplicate stays and nothing is lost; running the merge again finishes it. The merge itself is written on the kept contact's History.

Exporting a saved list was already part of the Find tab (SC-1144), so it is not repeated here. No new database table, so no SQL to run.

### Fixes after review

- Merging two contacts failed whenever the contact being kept had no email and the duplicate had one, because the database allows only one contact per email address in a list and the duplicate still held it. The email now moves onto the kept contact as the very last step, after the duplicate is removed. Until then it waits under "Other emails", so nothing is lost if the merge stops part-way.
- A hidden internal field (`__crm_meta__`) no longer shows up as a column to import into.
- Left as is: updates to people already in the list are saved one at a time, so a very large file of existing people can be slow.
