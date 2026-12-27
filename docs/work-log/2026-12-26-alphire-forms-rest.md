## 2026-12-26 — Restyle the forms on the rest of StarCaster's admin screens to Alphire UX

Every box on every admin screen now has a name a screen reader can read. 61 boxes in the page files (Assets, Acquire, Admin, Polls, Observe, Training and the Builder's page and template lists) and about 60 boxes the scripts build (Acquire and YouTube feedback forms, rule tables, the Assets and Video pickers) got an `aria-label`. This changes nothing anyone sees.

The check that enforces this (`npm run check:ui`, rule F1) used to cover five screens and count the rest. It now covers every page under `src/pages` and the four script files that build boxes, so a new unlabelled box fails the build.

Following Dane's choice on SC-1175 (narrow only checked forms), no form on these screens was moved to the new widths: each keeps today's look. Published pages are untouched, since only attributes in admin markup changed.
