## 2026-11-29 — Add an "Add to calendar" control to public event pages (#1119)

Visitors on a client's event page can now put the event in their own calendar
with one press. An **Add to calendar** button offers three choices: download a
calendar file (the kind Apple Calendar, Outlook and most phones open), open
Google Calendar, or open Outlook on the web. Each one comes with the title,
time, place and description already filled in.

For a weekly program, it adds the one date the page is showing, at that day's
own time if the time was changed for that day only. Otherwise someone could
turn up at the usual time on the day it moved. The button disappears when
there is nothing to add: a cancelled event, a cancelled date, or a date the
program does not run on.

The booking emails already made calendar files. Rather than write a second
copy, that code moved into a file of its own (`lib/calendarFile.js`), which
the emails and the event page now share. It also learned all-day events,
which it did not handle before. Six new browser checks read the times out of
the links the page actually draws. Each was broken on purpose to prove it
notices.
