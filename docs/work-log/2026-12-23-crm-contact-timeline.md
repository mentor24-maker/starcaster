## 2026-12-23 — CRM overhaul 2 of 7: show one timeline per contact

Opening a contact in the CRM now shows a History section under their details: the forms they sent, the meetings they booked (and cancelled or moved), the booking emails that went out or failed, notes, calls and emails you log by hand, and items from the Activity list linked to them, newest first. Before, that story was spread over separate screens or not kept at all.

You can add a note, call or email to the history and delete it again. If there is nothing yet, it says why (when the contact was added and from where). If one of the places it reads from cannot be reached it names that place instead of looking empty. A client site's own admin does not see Activity-list items, because that list is the agency's own outreach.

Needs `docs/SQL/crm_contact_notes.sql` run once for hand-typed entries to save; everything else works without it. Emails received are only there if logged by hand: nothing reads an inbox yet.
