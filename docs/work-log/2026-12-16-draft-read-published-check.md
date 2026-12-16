## 2026-12-16 — A draft or taken-down blog post or event can be read by anyone who has its id: apply the published check to every visitor read (#1235)

A visitor on a client's site could be shown a post or event that was not published. The "published only" rule for visitors now applies to every public read, and the related-posts list shows visitors published posts only. The site's own admin still sees the whole list. A test now covers each of these cases, and each fails without the fix.
