## 2026-12-10 — Build a native video editor for edited YouTube videos (slice 1: saving an edit)

The first piece of the hand video editor. There is no screen yet. This adds the
place a hand-made edit is kept: a list of which recording, where it starts and
stops, in what order, with any title cards and text.

Dane asked whether the existing rough-cut records could hold this. They cannot:
each belongs to one recording, and a timeline mixes several. So there is a new
table, and a second one that keeps a copy of every save, so there is a history
of choices for AI to learn from later. Nothing about Reel Spinner changed, and
no AI is used.

One SQL file has to be run on the live database before saving works:
`docs/SQL/video_hand_edits_setup.sql`.
