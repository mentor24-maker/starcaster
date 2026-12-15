## 2026-12-15 — Inbound email stopped on Nov 30: fix the docs (#1221)

Email sent to our alphire.agency addresses stopped being forwarded on
2026-11-30, because Resend was told to call `www.starcaster.pro`, an address
StarCaster started refusing that day. The inbound-email guide still told people
to use that address. It now says `app.starcaster.pro`, explains why the other
address cannot work, lists the "fenced" answer a wrong address gives, warns
that a disabled webhook loses mail for good, and records the outage. The test
email to admin@ is not recorded as passed: it still needs Dane to send it.
