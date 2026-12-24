## 2026-12-24 — Record email replies on the CRM contact timeline

When someone replies to an email sent from the CRM, the reply now shows up on
that contact's timeline as "Email received", and still lands in the sender's own
inbox. Before, a reply went straight to the staff member's inbox and StarCaster
never saw it.

How: each CRM email can carry its own Reply address on a "reply domain", with a
random key saved on the email's record. When mail arrives at one of those
addresses, StarCaster logs it against the right contact and passes the message
on, attachments included. A retry from the mail provider never logs or forwards
twice, and a half-finished delivery is refused back so nothing is lost.

It is off until a reply domain is set (`CRM_REPLY_DOMAIN`), so nothing changes
for any site today. Switching it on needs a short SQL file and one DNS record;
the steps are in `docs/INBOUND_EMAIL.md` section 6.
