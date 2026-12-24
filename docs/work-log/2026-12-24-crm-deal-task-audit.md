## 2026-12-24 — Record deal and follow-up changes on the contact timeline

The contact timeline now says when a card was taken off the sales board and when a
follow-up was added, reopened or deleted, with the signed-in person's email and the
time. Before this, those four things left no trace, so nobody could tell who had
removed a card or deleted a follow-up.

Moving a card between columns and finishing a follow-up were already on the timeline,
so they are not written a second time. Follow-ups that a form or booking adds by
itself are not recorded either, because no person did them. If the history line
cannot be saved, the card or follow-up change still goes through and the server log
says why; the timeline never shows an entry that was not written.

Review sent it back for three gaps, now fixed. Reopening a follow-up that was never
finished no longer writes a "reopened" line (a double-click used to). The removal
lines are now built from the row the delete itself hands back, so there is no
separate read that could fail without a trace. A very long title is shortened with
an ellipsis so the sentence is never cut off mid-word, and a card with no title
reads "Removed this contact's card from the sales board". The change-history
table's comments now list the new kinds of entry.
