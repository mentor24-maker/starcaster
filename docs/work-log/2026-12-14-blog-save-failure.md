## 2026-12-14 — Tell the editor when a blog post fails to save instead of answering success (#1203)

When the database briefly refused a blog post save, the code quietly wrote the post to a file the live site throws away, then told the editor "saved". A passing database hiccup was also remembered as "the table is missing" until the server restarted.

Now, when the database refuses a create, change or delete, the editor gets a plain error ("The post could not be saved: ...") and nothing is written to the file. "Post not found" is shown only when the post really isn't there. Only a confirmed missing table counts as missing, and that answer names the SQL file to run. Local development without a database still saves to the file. Saved-section and CRM-form versions of this fix are SC-1028 and SC-1027.
