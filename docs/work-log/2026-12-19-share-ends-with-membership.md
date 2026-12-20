## 2026-12-19 — Ending a project's library sharing when its linking member is removed (#1291)

A client can share their Builder library with another of their projects, but only while one account belongs to both. Removing that account used to leave the sharing switched on. Now removing a member ends any share that lost its link, and the Members screen says which ones ended. If ending one fails, the screen says that too instead of staying quiet.
