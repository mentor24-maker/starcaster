## 2026-12-13 — Every pull request fails its CI check because a cutaway-naming test depends on today's date

Two tests for the cutaway-naming watcher set a pretend clock for the job queue (noon-ish on 12 Dec) but the watcher itself read the real clock. Once a day had passed, a failed job looked old enough to retry, so the tests failed and every pull request's `verify` check went red. The tests now hand the watcher the same pretend clock, so they pass on any date. No product code changed.
