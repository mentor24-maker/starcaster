## 2026-12-16 — Tighten the limits on public booking (SC-1069)

The public booking form now follows the same rules as the contact form. Its
speed limits are counted in the database, so they hold on every server copy.
Each booking calendar has an hourly cap across all visitors, and the site's
staff get one short note a day when it is reached. The staff's booking emails
are capped too. The booking page also sends the signed page-visit stamp the
contact form uses. No live site has a booking calendar yet, so nothing
visitors see today changes.
