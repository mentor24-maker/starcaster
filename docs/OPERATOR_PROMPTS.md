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

## 2026-12-15: working SC-1050, the Google Calendar sign-in app

1. > I'm finding it too difficult to follow the instructions on SC-1050. Let's go through it step by step here.

   Led to: [SC-1050](http://mac-mini.local:4180/tickets/SC-1050) "No client
   can connect a Google Calendar in the Booking Manager: the Google sign-in app
   was never created for the live site" worked one step at a time in the
   session. The finding that StarCaster already had its own Google Cloud
   project, so the ticket's "create a project" step was not needed.
2. > I thought I had done all this. But tell me what I have to do from here.

   [pasted: screenshot of the Google console's Data Access page, in Cassidy's
   project]
   Led to: the diagnosis that his calendar set-up had been done in another
   product's project, now `docs/GOOGLE_CALENDAR_SIGN_IN.md` §6 and the new row
   in `docs/DOCTRINE.md` §7. Two recommendations he went ahead on without
   changing: use the existing Starcaster project, and start before Google's
   review.
3. > how do I get to the Audience page from here?

   [pasted: screenshot of the Google Calendar API page in the Starcaster
   project, Status: Enabled]
   Led to: confirmation that the Calendar API was already on, and the links in
   `docs/GOOGLE_CALENDAR_SIGN_IN.md` §1 that open the console on the right
   project.
4. > In production

   [pasted: screenshot of the Audience page: In production, External, 2 of 100
   users]
   Led to: the decision that clients are not added by hand as testers and that
   connections last, in `docs/GOOGLE_CALENDAR_SIGN_IN.md` §2. The Data Access
   permission list was left alone.
5. > created

   Led to: the sign-in client "StarCaster Calendar" (Web application) checked
   from its downloaded file without showing the secret, and
   `GOOGLE_CALENDAR_CLIENT_ID` set in Doppler prd and Vercel Production by the
   agent session. He also typed "created" on the ticket at 8:48 PM MT, as its
   card had asked, which moved SC-1050 to Queued; a `Waits on: SC-1051` line
   was added to its description so no build pass takes it early (`CLAUDE.md`,
   "Parking it on Dane mid-lane").
6. > done

   Led to: the secret he entered in Doppler checked against Google's file
   inside a shell variable, piped from Doppler into Vercel Production, and the
   live site rebuilt at 8:24 PM MT. The Vercel commands ran from the agent
   session, which rewrote `docs/DOCTRINE.md` §4.5. Progress note on
   [SC-1050](http://mac-mini.local:4180/tickets/SC-1050).
7. > TBH, I don't recall where to find Booking Manager. Was that a module?

   Led to: the finding, from the local database copy, that no site appeared to
   have a Booking Manager page. A read of the live database was refused twice.
8. > It's not there

   [pasted: screenshot of the Marinoff site's admin dashboard; it shows client
   contact details and is not copied here]
   Led to: [SC-1051](http://mac-mini.local:4180/tickets/SC-1051) "Clients
   cannot open the Booking Manager: sites whose admin area was set up before it
   shipped never got the page or its menu link", and `docs/DOCTRINE.md` §5.38.
9. > I'm a bit confused. This Booking Manager is a new feature, right. You're not saying that Marinoff had this feature before and lost it, are you?

   Led to: the answer that it is a new feature no existing site was ever
   given, and nothing was lost. That wording is now in `docs/DOCTRINE.md` §5.38
   and `CLAUDE.md` landmine 20.
10. > Let's wait for SC-1051. I won't bother with Marinoff or Delray. I'll add a Booking Manager to Dane of Earth.

    Led to: his decision recorded on
    [SC-1051](http://mac-mini.local:4180/tickets/SC-1051) and
    [SC-1050](http://mac-mini.local:4180/tickets/SC-1050). Nothing was added to
    either client site. SC-1050 stays open until a calendar is connected and a
    test booking is seen on Dane of Earth.
11. > /doc-it

    Led to: [SC-1053](http://mac-mini.local:4180/tickets/SC-1053) "Write down
    how the Google Calendar sign-in app is set up, and that an agent session
    can now run the Vercel commands" and its pull request, containing the new
    `docs/GOOGLE_CALENDAR_SIGN_IN.md`, `docs/DOCTRINE.md` §4.5, §5.38, §5.39
    and a §7 row, `CLAUDE.md` landmine 20 and the `hold-by-hand` correction,
    and this log. Memory: the Vercel note in agents-never-handle-live-secrets
    corrected, and the Google project note extended.
