## 2026-12-09 — Add usage controls to Reel Spinner (SC-965), slice 1: Pause AI

Reel Spinner spends Claude credit on its own whenever a recording lands. There is
now a **Pause AI** button on the Footage screen. While it is on, the Studio
worker makes no AI call for moments scoring, re-cuts or YouTube text; those jobs
simply wait and nothing is lost or marked failed. The free steps (download,
transcript, cut marks, rendering, upload) carry on. If the worker cannot read the
switch, it treats AI as paused rather than risk spending. The switch lives in a
new database table, so its SQL file has to be run once on production; until then
AI stays paused.

**Send-back fixes:** the worker now checks the Pause AI switch once per round and, while paused, skips the three paid steps altogether, so a pile of held jobs can no longer crowd out the free steps or hammer the database. The "N jobs waiting" number now counts all three paid steps, is written at most once a minute, and resets when AI is resumed. The switch is only ever read for one named project. The toggle re-checks the current state before flipping it.
