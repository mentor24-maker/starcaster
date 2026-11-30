## 2026-11-30 — Answer a real 404 status for unknown addresses on client sites (#1134)

When someone typed a wrong address on a client's site, the server answered
"200 OK" — the code that means "this page exists". Visitors still saw a Page
Not Found page, because the browser worked that out afterwards, but Google
reads the code, not the picture, and was being told a page existed where
none did.

Now the server answers "404 Not Found" for an address that clearly has no
page. Visitors see exactly what they saw before: the site's own Page Not
Found page, with its header, footer and colours.

The care went into when NOT to say 404. If the database is slow or does not
answer, the server cannot know whether the page exists, so it keeps the old
"200" — a wrong 404 on a real page would push that page out of Google, which
costs far more than a missing 404. The home page, private pages and blog
post addresses also keep "200". Each of those cases has a test, and each
test was checked by breaking the code on purpose and watching it fail.
