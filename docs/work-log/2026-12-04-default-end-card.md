## 2026-12-04 — Make Reel Spinner close on a default end card when no project is named (SC-954)

A recording that never mentioned WaveCenter, Alphire, StarCaster or Spirality
could not get its YouTube text, final video or upload: Reel Spinner refused to
pick an end card and the job stayed blocked for good. Now, when no moment names
a project, the recording closes on the WaveCenter card (Dane's "go" on the
proposal) and says so: the YouTube-text job's completion message and the final
render's record both carry the reason. Recordings that do name a project are
untouched. The one rule lives in `workers/studio/cards.js`, so all three steps
still agree.
