## 2026-12-16 — Tighten the limits on public booking (SC-1069)

The public booking form now follows the same rules as the contact form. Its
speed limits are counted in the database, so they hold on every server copy.
Each booking calendar has an hourly cap across all visitors, and the site's
staff get one short note a day when it is reached. The staff's booking emails
are capped too. The booking page also sends the signed page-visit stamp the
contact form uses. No live site has a booking calendar yet, so nothing
visitors see today changes.

**Review round 1 fix.** The per-calendar cap used to be counted before the requested time was checked, so junk requests for times a calendar never offers used it up and shut real customers out for an hour. It is now counted only when a booking is about to be saved. A new test covers it. A header comment in the page-visit stamp helper now says the booking route refuses a missing stamp.
