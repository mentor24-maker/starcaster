## 2026-11-30 — List published blog posts and events in each site's sitemap.xml (#1130)

A sitemap is the list of addresses a site hands Google so it knows what to
index. Ours only listed the Builder pages, and every blog article and event
lives behind one shared template page, so Google was never told any of them
existed.

Now each site's sitemap also names every published article (at the same
address the article's own "this is the real address" tag names, so Google
does not see two copies) and every published event. Drafts, articles
scheduled for later and cancelled events stay out.

The part that mattered most was what happens when the database has a bad
moment. The old lists quietly came back empty on a failed read, which would
have told Google "this site has no articles". The new reads say "I could not
read", and the sitemap then answers "try again later" instead of a shorter
list. Checked against Brandon Marinoff's site on the local copy of the
database: all 10 published articles listed, each matching its page's tag.
