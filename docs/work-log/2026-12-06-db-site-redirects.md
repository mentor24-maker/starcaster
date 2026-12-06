## 2026-12-06 — Store each site's old-address redirects in the database so they change without a deploy (#1145)

Until now, "old address -> new page" redirects for a client site (for example delraytennis.com's old WordPress addresses) lived in a table inside the code, so changing one meant a code change and a deploy. They now live in a database table, one set per project, and the live site reads them: save a change and visitors get it within about a minute.

The code table is still there as a safety net. A site with no rows in the database yet behaves exactly as before, and if the database cannot be reached for a moment the page still loads. An import script copies the two existing lists (delraytennis.com and daneofearth.org) across; run it once after the new table exists in production.

The new back end also refuses the mistakes the hand-built list had to avoid: a redirect that differs from its destination only by capital letters (it would send the page to itself forever), an old address that is a real page (it would hide that page), and malformed or duplicate addresses. It warns when the destination looks like a blog post's name, since posts live at /blog-post?post=name. The Project Settings screen that uses all this is the next ticket.
