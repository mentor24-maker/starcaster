## 2026-12-06 — Add a Redirects editor to Project Settings for a site's old addresses

Settings › Projects › Edit now has a **Redirects** section, folding open and shut like the others. It lists the site's old addresses and where each now goes, and lets you add, change and remove them without a deploy. The new page is picked from the site's own pages and blog posts (a blog post fills in the address it is really opened at, `/blog-post?post=<slug>`), or typed. If the server refuses a pair, its plain-words reason shows right under that row and nothing is saved. Removing asks first, and an empty list says why it is empty. Each row has a Test link that opens the old address on the project's custom domain.

To feed the picker, the redirects list call now also returns the project's published page and blog post addresses and its custom domain.
