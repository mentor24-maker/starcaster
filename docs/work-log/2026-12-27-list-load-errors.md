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
