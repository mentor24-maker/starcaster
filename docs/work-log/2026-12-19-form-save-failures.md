## 2026-12-19 — Tell the editor when a form fails to save instead of answering success (#PR)

The Builder's Forms screen could say "Form saved" when nothing was stored. If the database refused a save for almost any reason (a missing column counted), the code quietly wrote to a local file instead. On the live site that file cannot be written, and the code never checked, so it answered success with whatever the editor had typed. A database hiccup on edit or delete also showed "Form not found", and a failed list showed an empty list.

Now the fallback to the local file happens only when the forms table is truly absent (or no database is set up, as in local development). Any other refusal comes back as an error naming the reason. "Form not found" appears only when the form really does not exist, and a failed read of the list is an error rather than an empty list. The landing-page submit path also says the forms could not be read.
