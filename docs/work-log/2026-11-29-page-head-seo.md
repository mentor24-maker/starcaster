## 2026-11-29 — Send each page's real title, description and canonical tag in the first HTML (#1126)

Google reads the first copy of a page the server sends. On every StarCaster
client site that copy said "Loading…" and nothing else, because the real
page is drawn afterwards in the visitor's browser. Search Console flagged
wavecenter.com for it today.

Now the server looks the page up first and sends its real title
("About | WaveCenter"), a short description taken from the page's first
paragraph, and a canonical tag naming the page's one official address (the
same address the sitemap from #1125 lists). An address with no page is told
"do not index" up front.

Two things kept it safe. The lookup has a 1.2 second limit, and if it is slow
or fails the page goes out exactly as before, so this can never stop a site
loading. And blog posts and events, which all share one page using
`?post=…`, get no canonical. The ticket's "no query string" rule would
otherwise have told Google every post was a copy of that one page.
