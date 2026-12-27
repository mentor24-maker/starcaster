## 2026-12-26 — Restyle the forms on the rest of StarCaster's admin screens to Alphire UX

Every box on the admin screens now has a name, and thirteen forms have the shared look.

**Names.** Every box on every admin screen has a label or an `aria-label`: the page files, the boxes the scripts build (Acquire and YouTube feedback forms, rule tables, the Polls answer boxes, the shared table's filters and tick boxes, the image picker, the leads filters, the Contacts filters and import table) and the React panels. Where a visible label sits beside a box it is now tied to it, so clicking the label reaches the box. The check that enforces this (`npm run check:ui`, rule F1) used to read five screens; it now reads every page, every script except the Builder's, and every React panel, and it asks each box for its own name rather than looking at its neighbours. It has tests, including the three cases the first version let through.

**Look.** Edit and Create Category, Add Asset, the Google Drive import, Edit and Create Channel, the YouTube topic and run forms, Acquire Settings, the Web site forms, Reddit Thread Discovery, BlueSky posting, the Training filters and Admin Add and Edit User moved onto the shared form layouts: boxes are sized to what goes in them instead of stretching across the page. Each was opened at 1440, 1024, 768 and 375 beside `main`. Forms nobody opened keep today's look; the list, with the reason for each one left alone, is in `docs/ALPHIRE_UX.md`.

Published pages are untouched: only admin markup and admin styles changed.
