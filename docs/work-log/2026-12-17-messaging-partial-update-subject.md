## 2026-12-17 — Messaging: Email Subject no longer pretends to save (#1264)

Review found that the Emails screen's Subject box looked like it saved but the value was thrown away. The box is now labelled as a hint for AI suggestions only, and the save no longer sends it, so nothing is silently lost. Saving a subject for real would need a new database column and is left as a separate decision.
