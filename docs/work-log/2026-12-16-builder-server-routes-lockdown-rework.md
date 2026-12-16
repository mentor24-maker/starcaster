## 2026-12-16 — Tighten the web-address guard after review (#1243)

Review found that the check which keeps our server away from private web
addresses could be sidestepped in three ways. A public site could redirect the
hidden browser to an internal address, Site Import's own browser had no check
at all, and a few unusual spellings of private addresses were let through.

Now every step of a redirect is checked before it is requested, the browser
Site Import uses runs under the same check, and those address spellings are
refused. Live connections that a page opens on its own are closed, the lookup
of a site's address is done once per site instead of once per picture, and the
"already running" answer no longer uses up the hourly allowance. A short name
with no dot now says to include the full domain.
