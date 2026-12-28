## 2026-12-27 — Keep each project's YouTube videos separate in Acquire (review fixes)

Review of the first version found three problems, all fixed here.

- **Assigning YouTube comments to a campaign crashed every time.** The button's route called a helper that does not exist in that file. It now uses the same project helper as every other route there, and a new test goes through the real route.
- **One project could see another's video title** in its research list. The title lookup ran without a project. It now carries the project all the way down.
- **A server that was already running when the SQL is run kept believing the tables had no project columns.** Lists stayed unfiltered and new rows were saved without a project. That "no" now expires after a minute and the database is asked again. A "yes" is kept for good.

If anything was saved in that one-minute gap, running the SQL file a second time picks up the blank rows.
