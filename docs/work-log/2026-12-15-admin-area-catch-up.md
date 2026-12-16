## 2026-12-15 — Bring an existing admin area up to date: add missing pages and menu links (SC-1051)

Sites whose admin area was built before the Booking Manager shipped never got
its page or its menu link, and nothing existed to add them later. The admin-area
setup tool now does both in one run: it creates any admin page the site is
missing (as before) and appends a link for each admin page the "Admin Header"
menu lacks, in the right place, without removing or changing anything already
in the menu — so a menu the client edited by hand keeps its edits.

It is the first time this tool saves a shared header, and saving one rewrites
every page that wears it, so the dry run lists those pages first, `--apply`
reads the header back to confirm the links are there, and a site with no Admin
Header (or no recognisable menu) is reported as "could not check" with a
non-zero exit rather than called up to date. Not run on any live site here;
that is the next ticket (SC-1052).
