## 2026-12-23 — CRM overhaul 2 of 7: show one timeline per contact

Opening a contact in the CRM now shows a History section under their details: the forms they sent, the meetings they booked (and cancelled or moved), the booking emails that went out or failed, notes, calls and emails you log by hand, newest first. Before, that story was spread over separate screens or not kept at all.

You can add a note, call or email to the history and delete it again. If there is nothing yet, it says why (when the contact was added and from where). If one of the places it reads from cannot be reached it names that place instead of looking empty. Meeting times show in your own time zone, and a form whose name cannot be read is described that way instead of as deleted. Deleting a contact deletes its history entries too.

Activity-list items are not in the history yet: nothing links an Activity item to a CRM contact today, so showing that source would always read empty. It comes when that link exists.

Needs `docs/SQL/crm_contact_notes.sql` run once for hand-typed entries to save; everything else works without it. Emails received are only there if logged by hand: nothing reads an inbox yet.

Second review round: opening the same contact twice in a row (list, then Edit again) used to show a blank History; it now reloads every time. A slow save for one contact no longer wipes what you are typing for the next. A form with an empty name reads "an unnamed form". Before the database file is run, the History says plainly that hand-typed history is not set up on this site yet, instead of showing a database error. Form pages saved as site paths (like /contact-us) are now links, and the booking email line says "Latest booking email sent".
