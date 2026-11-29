## 2026-11-29 — Offer a ready-made Page Not Found page for sites that lack one (#1120)

Since #1118, a visitor who types a wrong address on a client's site sees that
site's own "Page Not Found" page — but only if someone had made a page at the
address `page-not-found`, and nothing told anyone that address existed.

Now Builder › Pages says so. A project without one sees a short notice above
its page table with a **Create Page Not Found page** button. One click makes a
draft page with a heading, a one-line apology and a "Back to home" button, in
the site's own theme, and opens it in the editor. The button points at the
home page by its record, not a copied address, so renaming the home page will
not break it.

If a page already sits at that address but is still a Draft or Private, the
notice says visitors cannot see it yet and offers **Open it** instead of making
a second one (two pages on one address would clash). Once it is Public, the
notice goes away.

The Builder › Pages menu opens the older table screen, which is frozen, so the
notice is mounted there as its own small piece — the same way "Shared by
Project" is — and also appears in the Builder workspace's page list.

While testing, this machine's local database copy turned out to have a stale
id counter on the published-pages table, so every local publish failed with a
misleading "run the setup SQL" message. That was reset on the local copy only;
production was not involved.

### Rework after review

Review found the notice was downloading every page far too often: twelve times
for one word typed in the Pages filter, and twice on every app load even when
nobody opened Pages. It was watching the whole screen for any redraw. Now it
only reads when the Pages screen is shown, when the project changes, or when
the page table itself re-reads its pages (which happens after a publish, delete
or visibility change, never on a filter or sort). Measured afterwards: 0 extra
downloads on app load, 0 while typing, 1 when the screen opens. The page list
inside the Builder workspace also no longer offers "Create" before the pages
have loaded, or after a failed read, so it cannot offer a duplicate.
