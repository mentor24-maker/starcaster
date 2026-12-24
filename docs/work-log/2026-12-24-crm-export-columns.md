## 2026-12-24 — Add a CRM export of contacts, deals and notes

The CRM's Find screen already had an Export button, but the file only held name, email, phone, tags, pipeline stage, source and date added. It now also holds every other field the CRM keeps for a person (the CRM's own custom fields and the standard ones), plus a "Last activity" date: the newest thing on that person's History (a form, booking, note, pipeline move, follow-up or email result).

Dane chose this smaller option (A) on the ticket. There is no owner column, and no separate deals or notes files.

The file is still only the people you searched for or ticked, from the signed-in project's own CRM. If a person's History cannot be read, their Last activity cell says "could not be read" instead of "No activity", so an empty cell never hides a failed read. If the extra columns cannot be fetched at all, no file is made and the screen says so.

**Review fixes (same day).** Export again works for a list of any size: the screen asks the server for the extra columns in groups of at most 500 people and writes one file, and if any group fails no file is made. The header row of the file is now escaped like every other row, so a field named "City, State" no longer shifts the headings. Also dropped an unused pipeline read from the export route.
