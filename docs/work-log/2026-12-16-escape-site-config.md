## 2026-12-16 — Escape a project's name where it is written into a page

Every public page carries a small settings block that includes the project's
name. The name is free text, so it is now written in a form that cannot end
that block early. One small shared function does it, with a test that fails
without it. Whether client pages should be served from the admin app's own
address is a separate decision, recorded on the ticket.
