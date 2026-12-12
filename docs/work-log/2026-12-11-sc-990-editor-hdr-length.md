## 2026-12-11 — Reel Spinner's Editor cannot preview or export an edit made from an iPhone recording (#1172)

Preview and Export in the Editor rendered a good video for about five minutes and then threw it away, saying "the video came out the wrong length". The video was fine. After rendering, the app asks a tool called ffprobe how long the finished file is. For iPhone HDR recordings, ffprobe adds a stray comma after the number ("557.893505,"), and the app could not read that as a number, so it decided the file had no length.

The reader now takes only the first value on the line, so the comma no longer matters. Tests cover the comma case, plain numbers, extra commas, and "no length" answers, which still read as no length. After this merges, the Studio worker on the Mac Mini needs a restart to pick up the change.
