## 2026-12-26 — Restyle the forms on the rest of StarCaster's admin screens to Alphire UX

Every box on the admin screens now has a name, and thirteen forms have the shared look.

**Names.** Every box on every admin screen has a label or an `aria-label`: the page files, the boxes the scripts build (Acquire and YouTube feedback forms, rule tables, the Polls answer boxes, the shared table's filters and tick boxes, the image picker, the leads filters, the Contacts filters and import table) and the React panels. Where a visible label sits beside a box it is now tied to it, so clicking the label reaches the box. The check that enforces this (`npm run check:ui`, rule F1) used to read five screens; it now reads every page, every script except the Builder's, and every React panel, and it asks each box for its own name rather than looking at its neighbours. It has tests, including the three cases the first version let through.

**Look.** Edit and Create Category, Add Asset, the Google Drive import, Edit and Create Channel, the YouTube topic and run forms, Acquire Settings, the Web site forms, Reddit Thread Discovery, BlueSky posting, the Training filters and Admin Add and Edit User moved onto the shared form layouts: boxes are sized to what goes in them instead of stretching across the page. Each was opened at 1440, 1024, 768 and 375 beside `main`. Forms nobody opened keep today's look; the list, with the reason for each one left alone, is in `docs/ALPHIRE_UX.md`.

Published pages are untouched: only admin markup and admin styles changed.

**Round 3 (review fixes).** The label check was reading too loosely, so it
passed boxes that had no name. It now reads each script properly (strings,
comments, regular expressions), accepts a label only when it names that very
box, and also reads the top-level React panel files it used to skip. That
turned up and fixed unnamed boxes in Contacts Settings, CRM field setup, the
environment settings editor, and five pick-lists in the game and gallery
screens. The feedback pop-ups link their visible labels to their boxes. The
Invitations form now uses the shared layout (its boxes were 1310px wide). Tests
cover each hole the review found.

### Round 4: the last unnamed boxes and a stricter check

The nine sign-in boxes (Login, Register, Forgot and Reset password) are now tied to their words, and the video-target search and the document pop-up box have names. The poll Question, Category and CSV boxes exist in two page files, so each now carries its own name instead of pointing at the first copy. The label check now also reads the sign-in page and the Builder's page pieces, no longer lets a `...` inside a handler stand in for passing props along, rejects an empty name, and flags an id that two boxes share.

### Round 5: long boxes, two unnamed switches, five more holes in the check

Seven boxes that hold long text were given the short width and cut the text off. They now take the long width (Alphire UX 6.4): the video address, title and hashtags on Edit YouTube Run, the hashtags on Bulk Edit, the Post URL on BlueSky posting, the Subreddit or URL box on Reddit Thread Discovery, and the Role list on Invitations. The CRM and Blog switches on Settings now have names. The label check no longer passes five cases it used to: a box inside a label with no words, a React box followed later in the file by a comment (`accept="image/*"` was read as the start of one), an empty `aria-label` set by a script, a box added to a `row` when another function has a label called `row`, and a tag split by a variable. Each has a test that failed before the fix.
