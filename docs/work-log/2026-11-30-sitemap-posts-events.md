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

**Fixed after review.** The reviewer found a quiet hole: if the database had a
brief hiccup while a server was starting up, the post and event reads could
mistake it for "this table does not exist", remember that, and from then on
answer "no articles" with a normal 200 — so Google would be told every article
was gone. The two reads now always ask the database when one is set up, and
report a refusal as a failure (the sitemap then says "try again later"). They
also give up with a failure, rather than looping forever, if the database ever
keeps returning the same page. And a site with no blog post page (or no event
page) no longer reads posts (or events) at all, so a hiccup there cannot take
its sitemap down.
