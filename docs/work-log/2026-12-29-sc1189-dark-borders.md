## 2026-12-29 — Replace light grey borders on StarCaster's admin screens with dark slate

The shared Alphire rulebook now bans pale grey borders, because they are hard to
see on form boxes, tables and dialogs. StarCaster's admin screens now draw every
ordinary border and dividing line in dark slate (`#475569`) instead of the pale
`#cbd5e1` / `#e2e8f0`. Plain buttons get the same border, a disabled one
included, and a hovered one still shows by going black.

The old pale name, `--border-light`, no longer exists. Every place that used it
now reads `--border-line`, which is dark in the admin and keeps the same pale
`#e2e8f0` everywhere else, because a leftover use would have drawn no border at
all, and a straight swap to the dark colour would have repainted tables, the
event calendar, cards and carousels on clients' live pages. A few stray pale greys written straight into admin
styles were changed too.

Clients' published pages, About, Explore, the legal pages, the Builder's
drawing of a page, the admin's previews of client pages and the CRM form
editor's preview keep exactly the colours they had. A new test fails if the
admin border ever drops below the readable contrast level, or if
`--border-light` comes back.

Review round 2 found more form fields and dialogs in the Builder and Acquire that
drew a pale see-through outline. They now draw dark slate in the admin only, a test
guards each, and the rulebook row says plainly that the Builder editor's cards and
tiles still have pale outlines.
