## 2026-12-16 — "Invitation only" sign-up opens to everyone whenever one database read fails: treat "could not check" as closed

Sign-up decides whether it is invitation-only by reading the invitations table. When that read failed or was slow, the site used to treat sign-up as open. Now only a confirmed missing table means open; a failed read answers "try again in a moment" and the sign-up form is not offered. A test covers the failed-read case.
