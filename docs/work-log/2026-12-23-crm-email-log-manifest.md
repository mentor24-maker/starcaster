## 2026-12-23 — Fix server startup crash from a route with no manifest

Review found that the new unsubscribe page had no "name tag" (manifest) in the
route list, so the server printed an uncaught error right after starting and
skipped the rest of its startup steps. I gave it one. The Outreach routes, which
were already on `main`, were missing the same tag, so I added it there too. A new
test now checks that every route module carries a complete tag, so this cannot
happen again unnoticed. I started the server and confirmed the "Route registry"
list prints with no error.
