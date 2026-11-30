# Operator prompts

Every prompt Dane (the operator) gave in a working thread on this repository,
word for word and in order, each followed by what it produced: tickets, pull
requests, doc changes, decisions. His prompts are what everything the loop
builds starts from, so this is the record of where each piece of work came
from. One section per thread, newest at the bottom. Earlier sections are
history and are not edited, except to fix a link that has gone wrong. Material
he pasted in (screenshots, logs, emails) is named in square brackets, not
copied. Anything secret is replaced with "[removed: secret]".

Written by the `/doc-it` skill. Tickets are in the tracker on the Mini
(`http://mac-mini.local:4180/tickets/<id>`).

## 2026-11-28: finishing SC-927, admin@alphire.agency mail through Resend

1. > I need help with SC-927. The ticket says: Add RESEND_WEBHOOK_SECRET for Production. Its value is the same Signing Secret you put in Doppler (it starts with whsec_; copy it from Doppler prd or from the webhook's page in Resend)
   >
   > I don't believe I've set this up in Doppler. I do see a webhook in Resend. What is my next step?

   [pasted: two screenshots, the Doppler starcaster prd config page and the Resend Webhooks page]

   Led to: a finding that the secret was already in Doppler prd (Dane had
   added it 2026-11-27, 9:49 PM MT) and was missing only from Vercel, which
   Doppler does not sync to. The `vercel env` command was refused by the
   safety classifier, so the Vercel form went to Dane. Now
   `docs/DOCTRINE.md` §4.5.
2. > Done with the Vercel EV.

   Led to: the save and the production redeploy confirmed from Vercel's
   metadata; the live route moved from `503 SECRET_MISSING` to
   `401 BAD_SIGNATURE`; Resend showed alphire.agency verified for sending and
   receiving. Progress note on
   [SC-927](http://mac-mini.local:4180/tickets/SC-927); the Gmail "Send mail
   as" step handed to Dane.
3. > Tool loaded.

   (Sent while a tool was loading mid-check; it carried no instruction.)
   Led to: nothing of its own.
4. > Received confirmation email and clicked Confirm button. Did not see any code.

   Led to: the delivery log showed Gmail's confirmation forwarded at 2:51 PM
   MT (the first real message through), and the round-trip test was handed to
   Dane with a second account. "The link is enough, no code needed" is now in
   `docs/INBOUND_EMAIL.md` §2.
5. > round trip test successful

   Led to: [SC-927](http://mac-mini.local:4180/tickets/SC-927) "Connect
   admin@alphire.agency to Resend so its mail reaches Dane's Gmail and he can
   reply from it" closed as Live, with a closing note listing each acceptance
   check.
6. > /doc-it

   Led to: [SC-947](http://mac-mini.local:4180/tickets/SC-947) "Write down how
   inbound email is set up for a domain, and that a secret in Doppler must also
   be added in Vercel" and its pull request, containing the new
   `docs/INBOUND_EMAIL.md`, `docs/DOCTRINE.md` §4.5, and this log, linked
   from `CLAUDE.md`. Memory: the Vercel-classifier note added to
   agents-never-handle-live-secrets.
