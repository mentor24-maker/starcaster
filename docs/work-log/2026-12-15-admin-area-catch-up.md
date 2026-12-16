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

Review round 1: the tool now finds an admin menu by what the existing admin
pages wear, not only by the exact name "Admin Header" (Delray's is called
"2c - Admin Header"), so it no longer builds a second header and calls the job
done. If the pages wear a menu it cannot read, it says could-not-check and names
it. The page list now includes pages created in the same run, the output names
any page left alone because its header copy was hand-edited, and a missing
first menu item (Dashboard) is placed first.

Review round 2: a menu link the Builder's page picker wrote (it stores the
page's id, not its address) is now recognised as the page it points at, so the
tool no longer adds a second "Booking Manager" or a duplicate Dashboard, and a
menu built entirely in the picker is read instead of called unreadable. New
links are written the same way, by the page's id, so renaming a page cannot
strand them. The tool also now trusts the header the existing admin pages
actually wear over one that merely has the name "Admin Header": if the two are
different, or some admin pages wear a menu it cannot read, it says could-not-check
and names both instead of reporting "up to date". And if saving fails part-way,
the undo record is still written before the tool stops with an error.
