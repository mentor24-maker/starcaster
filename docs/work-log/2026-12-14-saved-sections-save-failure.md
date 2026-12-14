## 2026-12-14 — Make saved section saves and deletes report failure instead of answering success (#1204)

When the database briefly refused to save, change or delete a saved section (a reusable header, footer or block in the Builder), StarCaster wrote a local file the live site throws away and told the editor it worked. A delete never even checked its own write. A short database hiccup was also remembered as "the table is missing" until the server restarted.

Now, with the database configured, a refused write is reported as a failure with a plain message and nothing is written to the local file. Only a confirmed "no such table" is treated as missing, and that answers with the SQL file to run. A passing hiccup is not remembered, so the next request asks the database again. "Not found" stays a 404, separate from "could not save". The local file is used only on a machine with no database at all, and a failed file write there is reported too.
