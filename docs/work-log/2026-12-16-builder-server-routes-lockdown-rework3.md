## 2026-12-16 — Site Import's own downloads now stay on public addresses (#1243)

Site Import's browser was already kept to public addresses, but the part that
then downloads every picture a page names, and reads a site's robots and
sitemap files, still fetched whatever address it was given. A public page could
name a private address as a picture and have it fetched and stored. Those
downloads now go through the same address check, with every redirect step
checked before it is followed; a refused address is recorded as that picture's
failure.

Smaller fixes: a form post turned into a plain page request stays a plain page
request through later redirects (it used to be turned back into the post); the
capture allowance is counted after the quick address check and before any
redirect lookup; the redirect lookup uses the capture's own browser name so a
site that redirects by device lands in the right place. A redirect that turns a
post into a plain request sends no body, though the browser library may still
add an empty content-type line to it.
