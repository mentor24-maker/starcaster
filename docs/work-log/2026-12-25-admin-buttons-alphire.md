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

**Third round, after review.** Some buttons had the right class but older style
rules still painted them black, grey or navy (YouTube Close and Ignore, the
Select and Preview buttons in the picker windows, Create Handler, the Activity
List add button, Run Test, the import arrow). Those old rules now keep only
layout, so every one of them is a plain white button, and the Activity List add
button is drawn as a button. Run Test saves nothing, so it is white. Three
section bars and diagram boxes are named exceptions with a reason. Remove on a
pipeline card, Remove a condition, Remove Tag and the Yes, Delete confirmation
are red. The button check now also catches a button declared then assigned
later, one made inside another call, a colour set with setAttribute, a React
style with padding or colour, and a React class built from words with no `btn`;
and it fails when a style rule repaints a class worn beside `btn`, so the
colour fault cannot come back unseen.

**Third round.**
The review found buttons that still looked wrong even though they carried the right class: older style rules named the container (a toolbar, a table) and painted every button inside it black or navy. Those rules now only place and size their buttons, so the YouTube toolbars, the picker toolbar, the image editor's flip buttons and the active-project button draw like every other button.

Buttons that remove things are red, buttons that approve or save are green (Delete Project in its dialog, every Approve and Agree, Update List, Add and Save). Row icons in tables are never blue any more, so a table no longer shows a blue icon on every row; the Substack Run screen, Find Channels / Writers / Subreddits and Analyze CSV give up their blue so each screen keeps one. About 45 labels are in Title Case.

The check grew to match: it now fails on a style rule that paints every button inside a container, on a button whose class is a variable holding no `btn`, and on a Delete, Remove, Save, Update or Approve button of the wrong kind (dialog actions and buttons made in code included), each with a test. Tests that looked for the old wording were updated.

### Fourth round (Dane chose A: only the review's short list)

- The Settings gear on Contacts and Acquire is now an ordinary white square icon button, not a black 42px one.
- Screens with more than one blue button now have one: Attach on video results, Discover Threads, Create Tool Job, and the per-row Write buttons on Engage (YouTube and Reddit) are white.
- Three labels on the replies screen are in Title Case.
- The button check now fails when code replaces an icon button's whole class list, which is how the gear lost its `btn`.
