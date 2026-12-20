## 2026-12-19 — Remove Reel Spinner from StarCaster (#1292)

Reel Spinner (the video footage, cutting and publishing tool) now runs as its own app, so this change takes its code out of StarCaster. About 200 files were deleted: the background worker on the Mac Mini, the admin screens, the server routes, the database access code, their tests and the installers.

The admin menu now has a single **Reel Spinner** link that opens the new app in a new tab. The three Mac Mini jobs that belonged to it (the Studio worker, Zoom intake and the disk keeper) were removed from the list of jobs StarCaster watches, so nothing raises an alarm for a job that is meant to be gone.

No database table or row was touched. The old `video_*` tables stay until Dane decides otherwise. One thing was left on purpose: Assets › Context still shows a "Reel Spinner reads this" switch, because removing it touches the whole Context notes feature and deserves its own decision.
