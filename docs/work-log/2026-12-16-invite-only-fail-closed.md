## 2026-12-16 — "Invitation only" sign-up opens to everyone whenever one database read fails: treat "could not check" as closed

Sign-up decides whether it is invitation-only by reading the invitations table. When that read failed or was slow, the site used to treat sign-up as open. Now only a confirmed missing table means open; a failed read answers "try again in a moment" and the sign-up form is not offered. A test covers the failed-read case.

Review follow-up: the check for "is the invitations table missing?" was too loose. A busy database answers with a "schema cache, retrying" message, and that was being read as "table missing", which opens sign-up. The invitations store now uses the shared missing-table test, so only a confirmed missing table counts. A busy-database case is now tested, and the test file no longer trips the test runner when the whole suite runs at once.
