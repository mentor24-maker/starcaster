## 2026-12-27 — Keep each project's YouTube videos separate in Acquire

Until now every project saw the same YouTube videos, topics and harvested comments in Acquire › Youtube, because the database tables had no project on them. This change makes each project see only its own.

What changed, in plain terms:

- **One new database file** (`docs/SQL/acquire_youtube_project_scope.sql`) gives the five YouTube tables a project, gives every existing row to the Dane of Earth project (nothing is deleted), and changes "this video is unique" to "this video is unique within a project", so two projects can each save the same video without one overwriting the other. It also adds the three columns the upcoming YouTube Feed needs on Activity. It is safe to run twice.
- **The app works before and after that file is run.** Saves now name the project in their conflict rule when the table has one, and fall back to the old rule when it does not, so nothing breaks in between.
- **Two places that read across projects now stay inside one:** the YouTube-comments audience list and the transcripts fed to the persona mash-up.

Tests: `scripts/builder/youtubeProjectScope.test.js` runs the real stores against a stand-in database in each state it can be in (before the file, after it, and half-way).
