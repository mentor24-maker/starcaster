## 2026-12-17 — Cancelling a site import is no longer ignored (#1274)

Pressing Cancel on a site import while it was capturing pages could be silently undone: the import worker saved its progress using a copy of the job it had read earlier, and that copy did not have the Cancel mark. The import then ran to the end. Now both Cancel and the worker's progress save change only their own part of the job as it is at that moment, and the capture step also looks for a Cancel between pages, so it stops quickly.

Review sent it back because the first test only checked the new helper, not the code that uses it. The worker's cancel decisions now live in `lib/siteImportCancel.js`, which the worker calls and tests can load, and a stopped single-stage run now also ends as cancelled.
