## 2026-12-15 — Make a client site's sitemap read only page addresses and dates, not every page in full (SC-1044)

A client site's `sitemap.xml` (the page list search engines read) used to load every page of the site in full, plus the header and theme work, only to list addresses and dates. It now asks the database for just the columns it uses: address, dates, the published and private flags, and the page's sections (needed to find which page holds the events module). The filters, order and 200-page limit are the same as before, and a test feeds both versions the same pages and checks the sitemap file comes out identical. A database error still answers "try later" rather than an empty sitemap. `robots.txt` never read pages, so it is unchanged.

One small difference: the events page is now found from the page's stored copy of its sections, not the live shared header or footer. That only matters if the events module sits inside a shared header or footer, which is unlikely.
