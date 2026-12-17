## 2026-12-16 — Nothing limits password guessing on either sign-in (#1255)

Both sign-ins (StarCaster's own, and a client site's admin area) now count
wrong passwords per account and per internet address, in the shared database
counter. An account gets at most five wrong passwords per fifteen-minute window
(the window starts at the first one); after that even the right password is
refused, with a message saying to wait up to fifteen minutes. On a client's own domain, the site sign-in now only accepts that domain's
project. On starcaster.pro, localhost and previews it still accepts any real
project (the Builder preview needs that), so there the per-account and
per-address limits are the only brake.
Failed and refused sign-ins are written to Observe's usage log. An address with
no account now takes as long to answer as a real one.

Each try is counted first, in one step, for the account and for the address, so guesses sent all at once cannot get
past the limit; a correct password starts the count over, and a database
hiccup is not held against the account. Anyone can keep an account locked by
sending five wrong passwords every fifteen minutes — the agreed trade-off for
having a lock at all.
