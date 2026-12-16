## 2026-12-16 — A redirected page now reports its real address (#1243)

The last fix checked every redirect, but it made a page that had been
redirected look as if it still lived at the address first typed. Site Import
uses a page's real address to work out where its links and files point and to
spot two addresses that are really one page, so it would have got those wrong
on any site that redirects (http to https, a bare domain to www., and so on).

Now the redirects are followed and checked first, and the browser is sent
straight to the final public address, so the page knows where it really is.
The in-browser check stays on as a second line of defence. Also: a redirect
that turns a form post into a plain page request no longer carries the form
data along, the capture allowance is only used up by addresses that pass the
check, the training run now gives up after 15 minutes instead of blocking the
button until a restart, and a few more reserved address blocks are refused.
