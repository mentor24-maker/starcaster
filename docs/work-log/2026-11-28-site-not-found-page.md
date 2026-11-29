## 2026-11-28 — Wrong addresses on StarCaster sites show 'Coming soon.': show the site's own Page Not Found page (#1118)

Until now, if a visitor typed a wrong address on any client site, they saw
the words "Coming soon." on a blank white page — which looks like the site is
unfinished, not like they mistyped.

Now the site shows its own Page Not Found page instead: whatever page that
site has published at the address `page-not-found`, with its normal
background, header and footer. WaveCenter already has one (the water-ripple
background with a "Page not found" box and a button back home), so it works
there as soon as this is live. The address bar keeps what the visitor typed.

A site that has not built such a page shows a simple "Page not found." with a
link to its home page. A brand-new site with no home page still says "Coming
soon." at its front door, and a temporary server problem is never reported to
a visitor as "this page does not exist". Search engines are told not to list
wrong addresses as real pages.
