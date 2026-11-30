## 2026-11-29 — Client sites now answer robots.txt and sitemap.xml (#1125)

Google asks every website for two small files before anything else:
`robots.txt` (which parts it may read) and `sitemap.xml` (the list of pages).
Every StarCaster-hosted site answered both with "Not found", so Google had no
page list for wavecenter.com or any other client site. Search Console's email
about wavecenter.com on 2026-11-29 is what surfaced it.

The cause was one routing step on Vercel. It forwards a client site's
addresses to the app, but it skipped anything that looks like a file name,
and both of these end in `.txt` / `.xml`. It now forwards exactly those two.

Each site builds its own pair from the domain stored on its project, so
`www.` and the bare address agree and nothing is hard-coded per client. The
sitemap lists published public pages, with the home page first, and leaves
out private admin pages, the Page Not Found page, and the sign-in page.
If the page list cannot be read, the site says "try again later" rather than
handing Google an empty list, because an empty list tells Google the site has
no pages at all.

Still to come: real page titles, descriptions and the "official address" tag
in the first HTML Google reads (SC-937).

**Rework after review (same day).** Two fixes:

- **The addresses now match the site's real main address.** Some sites live
  at `www.` (brandonmarinoff.com) and some at the bare name (wavecenter.com).
  The first version always used the bare name, so Marinoff's sitemap listed 35
  addresses that each bounce to `www.`, and Google does not index a page from a
  sitemap address that bounces. Vercel does the bounce before our code runs, so
  the address the request arrived on is the real one; the files now use it,
  but only if it is this site's own name with or without `www.`. Any other
  address falls back to the stored one, so the file can never name someone
  else's site.
- **A database hiccup now says "try again later" (503), not "no such site"
  (404).** Before, if the database could not be reached while looking up which
  site a request was for, `/sitemap.xml` answered 404, which tells Google the
  site is gone. Only these two files changed; ordinary pages behave as before.
