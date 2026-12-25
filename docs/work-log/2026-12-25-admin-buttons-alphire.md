## 2026-12-25 — Draw StarCaster's admin buttons in the four Alphire kinds

Every button in StarCaster's admin is now white, blue, green or red by what it
does. Buttons that save, update or approve are green (all the "Update ..." ones
used to be blue, so edit screens showed two blue buttons). Where a screen had
several blue buttons, only its main action stays blue. The three older names
for a white button are gone from the admin screens, and inline sizes and
colours on buttons were removed. Small icon-only buttons are now square, 32px
(24px in a table row), each with a label for screen readers.

A new check (rule B2 in `npm run check:ui`, part of `npm run verify`) now fails
the build, naming the file and line, if a plain or mis-coloured admin button
comes back. Clients' published pages are untouched: the new rules only apply
inside the admin screen. Also folded in three follow-ups from the review of the
previous ticket: the Alphire check now reads every `:root` block, reads the
hand-back of the two button heights, and guards the box-width classes.

**Second round, after review.** The button check now also reads the React admin
panels and buttons built in code, which is where the first version could not
see; that turned up about seventy more, and they were fixed or named as
exceptions with a reason (tabs, chips, picture tiles). Buttons that remove
things (Remove, Delete, Revoke, Disconnect) are red everywhere. Screens that
still showed several blue buttons (Connections, Acquire, Builder Pages, Project
Edit, Fonts) keep one; a selected filter is shown by an outline rather than by
turning blue. More button words are Title Case. Note for testing: on the
contact edit screen, Update Contact is green and nothing is blue, because
Invite Contact to Project is now white.
