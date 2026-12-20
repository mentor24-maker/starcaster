## 2026-12-19 — Alarm on the bus when Resend's inbound-mail webhook is disabled, on the wrong address, or refused (SC-1048)

Email to the alphire.agency addresses stopped being forwarded on 2026-11-30 and
nobody knew until 2026-12-15: the Resend webhook pointed at www.starcaster.pro,
which the API fence refuses, and Resend then switched it off.

There is now a check, `npm run inbound-mail-watch`, that the bus-relay wake runs
once an hour on every machine. It reads Resend's webhook list, then knocks on the
address Resend actually calls. If the webhook is off, missing, on the wrong host,
or that address answers anything but the healthy refusal, the bus is told once
per six hours, with one all-clear when it recovers. If Resend itself cannot be
read, it says "cannot tell" rather than pretending all is well. It only reads and
reports; it changes nothing in Resend. The docs now describe it.

Review fix (same day): trying out the check with `--url` (a made-up address) could post a fake alarm to the bus and mark it as sent, which would silence the real alarm for six hours. Now `--url` is always a dry run: it prints what it would post and never posts or writes a marker. A test covers it. Also restored a one-line formatting slip in `package.json`.
