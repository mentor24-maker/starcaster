## 2026-12-07 — Turn away public form submissions from bots that never loaded the page (page-visit stamp) (#1150)

A bot can post to the public form address without ever opening the page. Now
the form on a live page picks up a "page-visit stamp" from our server when it
appears (the time, signed so it cannot be faked) and sends it back. A fake
stamp, one under 3 seconds old or one over 6 hours old is thanked politely and
thrown away. A tab left open overnight gets a fresh stamp by itself, and a very
quick person is simply held for a moment, so nobody has to retype.

Forms already pasted onto other websites cannot send a stamp, so a missing one
is still let through and written to the server log. Refusing those is a later
decision, once the log shows only bots send them.
