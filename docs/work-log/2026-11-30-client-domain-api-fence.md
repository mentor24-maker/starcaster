## 2026-11-30 — Fence authenticated API routes off client custom domains (#1131)

Every StarCaster admin address (Settings, Projects, Observe, saving Builder
pages and the rest) also answered on every client's own web address, such as
brandonmarinoff.com. Someone signed in to StarCaster could use the admin
system through a client's site address, which it was never meant to serve.

Now a client's address only answers what its public site actually uses: the
pages, the contact and CRM forms, booking, the published blog and events, the
Tasks module, and the client's own admin sign-in. Anything else gets a plain
"This address only serves the public site." refusal, even for someone signed
in to StarCaster. The admin app at app.starcaster.pro is unchanged.

Clients' own admin pages on their own domain keep working, but only with
their own admin sign-in; a StarCaster sign-in does not count there.

Nothing a visitor could do before has been taken away: every address that is
now refused already refused visitors, because they have no sign-in. The list
of allowed addresses is shared with the rule that decides which addresses
need a sign-in at all, so the two cannot drift apart.
