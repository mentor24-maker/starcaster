## 2026-11-30 — Keep the ?post= address in blog post canonicals and use the post's SEO fields (#1127)

Every blog post on a client site opens on one shared post page, with the post named in the address (`?post=my-post`). Until now the server told Google the same thing about every post: the post page's title, and no official address. To a search engine, all of a site's posts looked like one page.

Now each published post sends its own title (its SEO title, or its plain title), its own description (its SEO description, or its excerpt) and its own official address ending in `?post=<its slug>`. Drafts and posts from other sites get nothing of theirs into the page, so an unpublished title can never leak to a visitor. If the post can't be read in time, the page still goes out exactly as before.

Checked on a local copy of brandonmarinoff.com: two posts gave two different titles and addresses, a tracking tag was dropped from the address, and a post switched to draft showed only the post page's own title.
