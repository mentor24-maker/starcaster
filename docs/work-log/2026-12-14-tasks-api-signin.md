## 2026-12-14 — Require sign-in for the tasks API, which today lets anyone create and change tasks

The old task list address (`/api/tasks`) was waved past the sign-in check, so anyone on the internet could create and edit task rows. Nothing in StarCaster calls it any more (its user, the Roger dev agent, was retired in August), so the pass was removed: the address now needs a sign-in like everything else. A new test checks an anonymous create, edit and new-thread call each get a 401 and touch no database, and it fails if the pass is put back.
