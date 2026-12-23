## 2026-12-23 — CRM overhaul 4 of 7: Leads go cold because nothing reminds anyone to follow up: add follow-up tasks with due dates to contacts

Until now nothing in the CRM reminded anyone to get back to a lead, so leads went cold quietly. The CRM now has a **Follow-ups** tab. Each follow-up is attached to a contact ("Call Maria back"), has a due day and says who it is for. The tab lists what is owed with overdue items first, in red, with how many days late each is. Today's come next and later ones last. A "Just me" filter shows only your own follow-ups plus the ones assigned to nobody.

Ticking a follow-up off writes it onto the contact's History (the timeline from the second ticket in this series). Deleting a contact removes its follow-ups too.

A form can now add a follow-up by itself, due a chosen number of days after someone sends it, and so can a booking, counted from the day of the meeting. Both are off until a site turns them on, and a contact who already has an open follow-up from the same form or from bookings is not given a second one.

One SQL file needs running in Supabase (`docs/SQL/crm_tasks.sql`); until then the tab says follow-ups are not set up on this site rather than looking empty.
