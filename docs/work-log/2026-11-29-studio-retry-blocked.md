## 2026-11-29 — Reel Spinner: Dane's longest recording never gets its cuts found, because a stuck job can't be retried (#1122)

When a step of the Studio video pipeline runs into something it cannot get
past, it parks that job as "blocked" with a reason and never tries again on
its own. That part is right. What was missing was a proper way to say "the
problem is fixed now, try again": every reason told the reader to delete the
job from the worker's to-do list by hand, which is not something anyone should
do to a running program.

There is now a command for it, `npm run studio:retry-blocked`, run on the Mini.
On its own it only lists the parked jobs and why each one stopped; with
`--apply` and a job number (or a step, or a recording) it puts those back in
line. The catch-up scripts also stopped pretending a parked job was "waiting" —
they now list it as BLOCKED with its reason.

The ticket's starting point turned out to be wrong, and the review caught it.
Dane's 106-minute Zoom recording from November 1st was never missing its cuts:
a second job found them (1,214 seconds to trim) forty minutes after the first
one gave up, on November 9th. The parked job was a leftover that made it look
as if the recording had none. So the command now checks for exactly that: a
parked job whose work a newer job already finished is marked done, and named
as such, instead of being run a second time and overwriting good results.
