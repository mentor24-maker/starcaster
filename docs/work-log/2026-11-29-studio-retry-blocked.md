## 2026-11-29 — Reel Spinner: Dane's longest recording never gets its cuts found, because a stuck job can't be retried (#1122)

When a step of the Studio video pipeline runs into something it cannot get
past, it parks that job as "blocked" with a reason and never tries again on
its own. That part is right. What was missing was a proper way to say "the
problem is fixed now, try again": every reason told the reader to delete the
job from the worker's to-do list by hand, which is not something anyone should
do to a running program. So Dane's 106-minute Zoom recording from November 1st
sat for three weeks with no cuts found, even though the transcript it was
waiting on had been fixed sixteen minutes after the job gave up.

There is now a command for it, `npm run studio:retry-blocked`, run on the Mini.
On its own it only lists the parked jobs and why each one stopped; with
`--apply` and a job number (or a step, or a recording) it puts those back in
line. The catch-up scripts also stopped pretending a parked job was "waiting" —
they now list it as BLOCKED with its reason, which is what would have pointed
straight at this recording three weeks ago.
