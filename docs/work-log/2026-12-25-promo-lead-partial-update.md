## 2026-12-25 — Changing one box on a promo lead wipes the lead's email, name and other details

On the Promo Leads grid, changing one box (say the status) saved that box and
quietly blanked the lead's name, company, phone, source, notes, tags and custom
fields. The server was filling every field the edit did not mention with an
empty value and saving it. Editing a lead now sends the server only what was
actually changed, and a blank box in the request is treated as "not sent". The
lead's type is no longer re-stamped on an edit either. Creating and importing
leads work exactly as before. A new test edits one field on a fully filled-in
lead and checks everything else is unchanged, with the shared people table on
and off; it fails when the fix is taken out. Existing leads that already lost
details are not repaired here.
