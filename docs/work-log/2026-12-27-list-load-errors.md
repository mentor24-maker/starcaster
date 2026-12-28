## 2026-12-27 — Show a failed list load on its own screen, once, until retried

When a list on an admin screen could not be loaded, some screens said so in
passing and some said nothing at all. The Messaging "Create Content" screen
was one of the silent ones: if its list of topics failed to load, the topic
dropdown just came up empty and nobody was told why.

Now a failed load says so in the one message strip, on the screen the person
was looking at when they asked for it. If they have already moved on, nothing
appears. The message stays until they press its ×, try again, or open another
screen, and it goes away by itself once a retry works.

A few specific things this fixes: contacts, segments and campaigns failing
together now show three messages instead of one; YouTube Comments shows one
message (not two that disagree) and Refresh Queue clears it; the 15-second
background refresh there no longer wipes out or repeats an error; a failed
re-read after saving a schedule no longer puts the old schedule back; and after
switching client, a failed read no longer leaves the previous client's queue on
screen. Published sites are untouched.

Review sent this back once, so it now works like this: every failed list on a
screen shares one line (a dozen failing together is one message to close, not a
dozen); a message that was fixed by a retry stays gone; a message is written on
the screen where the read started, not where it failed; the YouTube timer no
longer takes back an error nobody has seen; Refresh Queue keeps the video you
picked and only says "Refreshed" when both lists loaded; and Admin Users and CRM
now report failed loads the same way.

**Second send-back (Dec 28):** The review found seven more places where a load error could show on the wrong screen, come back after being closed, or vanish. These are fixed:

- A slow answer for the previous client can no longer put that client's YouTube queue on screen.
- Opening Admin Users or CRM and leaving before the read fails no longer writes an error on the screen you moved to.
- Closing the YouTube Comments error no longer lets the next timer tick write it again.
- The YouTube video list and the comment queue are now tracked as two reads, so a good queue read cannot hide a failed video list.
- An older read of the same list answering late can no longer leave an error over a list that loaded.
- A failed content-formats read gives one error, not two. A failed thumbnail read also gives one.
- Opening another screen redraws the line so it names only the lists still failing.

Also fixed: videos are labelled with the client noted before the request, the old client's schedule note is cleared on a switch, the Posts editor and the simple Posts list no longer share an error key, and retrying one failed list no longer pushes a "Post cloned" message away.

### Rework round 3 (2026-12-28)

Reviewers found the last few ways a "could not load" line could still go wrong, and each is now closed:

- A failed Messaging formats read no longer gives two errors: the module loop in `public/app.js` skips an error the load line already reported.
- Several screens asking for the same topics list at once now share that read, so when it works the error goes away instead of staying over a good list.
- Fixing one of several failed lists while a "Post cloned" message is on show now changes the words the waiting line will come back with, so a fixed list is not named again later.
- On YouTube Comments, a timer read that began before a save and answers after it no longer puts the old schedule back, and switching client no longer keeps the previous client's agent.

Five new tests (R21 to R25) run the real scripts; each was broken once on purpose and failed.

### Rework round 4 (2026-12-28)

Dane chose one more round limited to four fixes found in review:

- YouTube Comments: opening the screen again after a save whose re-read failed keeps the schedule just saved, instead of putting the old one back.
- Messaging thumbnail images: the read now starts once the project is known, so a failure is shown instead of silently dropped.
- Messaging formats: a failed re-read after saving or deleting a format gives one error, not two.
- YouTube Comments: an older queue read that answers last no longer makes an empty queue say it could not be loaded.

Four new tests (R26 to R29) run the real code; each was broken once on purpose and failed.
