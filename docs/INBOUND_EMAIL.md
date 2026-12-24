# Inbound email: receiving mail for our domains

**Last updated:** 2026-12-15 · **Live since:** 2026-11-28 (admin@alphire.agency)

StarCaster can receive email sent to an address on one of our domains and pass
it on to a real inbox, attachments included, with Reply going back to whoever
wrote. A domain with no mail service of its own can therefore still have a
working contact address. The first one is **admin@alphire.agency**, which
forwards to Dane's Gmail. That address is the public contact on Alphire's
privacy policy, Cassidy's privacy policy and the terms of service.

Built by SC-926 (the receiving code), SC-927 (switching it on for
alphire.agency) and SC-928 (the settings screen). The table definitions are in
`docs/SQL/inbound_email_setup.sql`.

## 1. How a message travels

1. The domain's **MX record** points at Resend. MX is the DNS record that says
   which server takes the domain's mail.
2. Resend receives the message and calls
   `POST https://app.starcaster.pro/api/webhooks/resend/inbound` with an
   `email.received` event. A webhook is a web address one service calls to tell
   another that something happened. **The webhook must be on a system host
   (`app.starcaster.pro`), never `www.starcaster.pro`.** Since 2026-11-30
   (SC-943, `lib/clientDomainApiFence.js`) every host that is not a system host
   answers `/api/` calls with `403 CLIENT_DOMAIN_API_FENCED` before StarCaster
   logs anything, so mail sent to a webhook on `www.starcaster.pro` is lost
   without a trace. Do not loosen the fence; fix the webhook's address.
3. `routes/inboundEmail.js` refuses the call unless it carries Resend's
   signature, made with `RESEND_WEBHOOK_SECRET`. `lib/resendInbound.js` then
   looks up the address's **route** (where it forwards to), fetches the body
   and attachments from Resend, and sends the message on.
4. Each delivery is written to `inbound_email_deliveries`, keyed by the
   delivery's own id. Resend re-sends a delivery under the same id, so a repeat
   never forwards twice. A forward that fails is posted to the bus and refused
   back to Resend, which tries again. Mail is not dropped silently.

**One secret covers every domain.** All domains share one webhook, so adding a
domain later needs no new secret and no Vercel change.

**The same webhook also carries two reports about emails the CRM sent**
(SC-1155): `email.delivered` and `email.bounced`. They are signature-checked
the same way and handled by `lib/crmEmailEvents.js`, which matches them to the
row in `crm_contact_emails` by Resend's email id. An event for an email the
CRM did not send (a booking email, a form alert) is answered 200 and changes
nothing. They never touch the forwarding below.

**It also carries `email.opened`** (SC-1162): the first open and a running
count go on the same row (`docs/SQL/crm_contact_email_opens.sql`), and the
timeline shows "Email opened". Resend re-sends a delivery under the same
`svix-id`, so a repeat is not counted twice. Resend only sends the event once
**open tracking is switched on for the sending domain** (Resend, Domains) and
`email.opened` is ticked on the webhook; an agent session does both after the
merge and reads them back. An open is a hint, not proof: some mail programs
open every email automatically and others block the tracking picture.

## 2. Adding a domain: who does each step

Each step names who does it. Dane's steps need his browser login (DNS host,
Gmail) or a secret value. An agent session does the rest.

1. **Agent session, Resend:** add the domain with **receiving and sending both
   on**, and read off the exact records Resend asks for. For alphire.agency
   that was five records: MX `@` (receiving), a DKIM TXT, an MX and an SPF TXT
   on `send`, and a CNAME `rsend`. Check `dig MX <domain> +short` first. If the
   domain already receives mail somewhere, a new root MX takes that mail away.
2. **Dane, the domain's DNS host** (GoDaddy for alphire.agency): add the
   records exactly as listed, and press Save on each one. The agent session
   then reads them from the host's own nameserver (`dig @<ns> ...`) and asks
   Resend to re-check. The sending (SPF) side can show *pending* for a few
   hours after the records are already correct, so read it again later rather
   than re-adding records.
3. **Only once, already done:** the webhook in Resend
   (`email.received`, plus `email.delivered` and `email.bounced` since SC-1155 and `email.opened` since SC-1162,
   endpoint above) and `RESEND_WEBHOOK_SECRET` in
   **both** Doppler `prd` and Vercel Production, followed by a redeploy.
   Doppler does not copy secrets into Vercel (`docs/DOCTRINE.md` §4.5).
4. **Agent session:** add the route (address → destination inbox) on
   **Settings › Projects › (the project) › Email**, and read it back.
5. **Dane, Gmail, only if he wants to reply *as* the address:** first make a
   Resend API key with **Sending access** for that domain. Then in Gmail go to
   Settings › See all settings › Accounts and Import › Send mail as › Add
   another email address. SMTP server `smtp.resend.com`, port `465`, SSL,
   username `resend`, password the key. Gmail mails a confirmation to the new
   address. Clicking its link is enough; the code in the same email is an
   alternative, not a second step. That email arriving is itself the first real
   test of receiving.
6. **Agent session with Dane, the round-trip test** (section 4).

## 3. Is it working? Reading it from outside

**The live route says whether it has its secret.** Post to it with no
signature:

```
curl -s -X POST https://app.starcaster.pro/api/webhooks/resend/inbound \
  -H 'content-type: application/json' -d '{}'
```

| Answer | Meaning |
|---|---|
| `503 SECRET_MISSING` | The running build has no `RESEND_WEBHOOK_SECRET`. Either Vercel does not have it, or it was added after the build started. Every real email is refused (Resend keeps retrying, so nothing is lost yet). |
| `503` naming missing tables | `docs/SQL/inbound_email_setup.sql` has not been run on production. |
| `403 CLIENT_DOMAIN_API_FENCED` | You probed a host that is not a system host (for example `www.starcaster.pro`). If this is the address in Resend's webhook, the webhook points at the wrong host: change it to `app.starcaster.pro`. Resend disables a webhook after repeated refusals. |
| `401 BAD_SIGNATURE` | **Healthy.** The secret is loaded and the route is checking signatures; it refused the probe only because the probe was unsigned. |

**Check the webhook's status as well as its address.** A disabled webhook stops
Resend sending events at all, and mail received while it is off cannot be
replayed from StarCaster: it exists only in Resend's received mail. A healthy
probe above proves the route, not that Resend is calling it.

**A watchdog asks both questions every hour (SC-1048).** `npm run inbound-mail-watch`
reads Resend's webhook list, finds the `email.received` webhook, and posts the
unsigned probe to the address it actually calls. It alarms on the bus when the
webhook is disabled, missing, or on a host that is not a system host, and when
the probe answers anything but `401 BAD_SIGNATURE`. It reads CANNOT TELL (also
posted, never a pass) if Resend cannot be read, for example a key that is
allowed to send but not to list webhooks. `--check --dry-run` says what it
would post; `--url <address>` rehearses one address without reading Resend.
`scripts/run_bus_relay.sh` runs it on every machine's wake with `--scheduled`,
which keeps it to one real reading an hour. It exists because from 2026-11-30
to 2026-12-15 the webhook sat on `www.starcaster.pro`, behind the SC-943 fence,
and no mail was forwarded for two weeks without a sound.

**The delivery log is `inbound_email_deliveries`.** It has one row per message:
who, to whom, the subject, `outcome` and `error`, but never the body.
`forwarded` is success. `no_route` means no switched-on route for that address.
`refused` means it would have looped back into one of our own addresses.
`failed` means Resend will retry. An agent session reads it through the
Supabase REST API under `doppler run -p starcaster -c prd`, selecting only those
columns.

## 4. The round-trip test

The test needs a **second account** Dane can read, not the Gmail the address
forwards to. Gmail hides mail you send to yourself, so a self-test proves
nothing.

1. From the second account, send a message with a small attachment to the
   address.
2. It should arrive in Dane's Gmail within a minute, attachment intact, and
   Reply should address the second account.
3. Reply, choosing the domain address on the **From** line.
4. The second account should receive it from the domain address, not in spam.
5. The delivery log should show exactly one `forwarded` row for the message.

Passed for admin@alphire.agency on 2026-11-28 at 2:55 PM MT.

**Outage, 2026-11-30 to 2026-12-15.** No mail to an alphire.agency address was
forwarded. Resend's webhook still pointed at `www.starcaster.pro`, which the
SC-943 fence refuses (see section 1). Nothing alarmed; it was found on
2026-12-15. Dane changed the webhook to `app.starcaster.pro`, a route for
dane@alphire.agency was added, and four dane@ events were replayed and
forwarded on 2026-12-15, 2:16 to 2:17 PM MT.

**Still waiting on Dane:** the round-trip test for admin@alphire.agency after
the fix. It needs one message from a second account he can read; the delivery
log should then show one `forwarded` row for it. Not recorded as passed until
that row is seen.

**First forwards from a new domain sometimes land in Gmail's Spam.** Mark one
"Not spam" and Gmail learns.

## 5. Who may add or change an address (SC-1064, 2026-12-16)

Adding a received address, or changing where one forwards, is a **platform
owner or admin** job. A project's own owner or admin can still switch a route
on or off, delete it and read its log. The address must sit on the project's
**mapped custom domain** (`domain`, unique per project). The free-text site
address fields no longer count: any member can type anything into them.
Because only a platform owner or admin sets the forward-to address, no
separate confirmation link is sent; if that rule ever widens, a link sent to
the new forward-to address must come first.

## 6. Reply addresses: replies to CRM emails (SC-1163, 2026-12-24)

An email sent from a contact's **Send email** box used to carry the staff
member's own address as its Reply address, so a reply went straight to their
inbox and StarCaster never saw it. With a **reply domain** set, each CRM email
gets its own Reply address, `r-<32 random letters and digits>@<reply domain>`.
The random part is saved on that email's row in `crm_contact_emails`
(`reply_key`) next to the sender's address (`reply_to_email`).

When Resend receives a message for such an address, `lib/resendInbound.js`
checks it **before** any forwarding route:

1. The key is looked up. No match: recorded as `no_route`, nothing logged or sent.
2. A match adds an **Email received** entry to that contact's timeline, in the
   email's own project, holding who wrote, the subject and the text (cut to the
   note length limit).
3. The whole message, attachments included, is forwarded to the staff member
   who sent the original, with Reply set to the contact so their answer goes
   back to the contact.

The delivery is recorded in `inbound_email_deliveries` under Resend's delivery
id, so a repeat logs and forwards nothing more. If the timeline entry cannot be
saved, or the forward fails, the delivery is recorded as failed and Resend is
told to try again; the timeline entry's id is made from the delivery, so a
retry never writes it twice.

**The setting:** `CRM_REPLY_DOMAIN`, for example `reply.starcaster.pro`. **Empty
or unset, CRM emails go out exactly as before** and none of the above runs. It is
read when the server starts: on Vercel a changed value needs a redeploy
(CLAUDE.md landmine 10).

**Switching it on, in this order:**

1. Run `docs/SQL/crm_contact_email_replies.sql` (adds the two columns). Do this
   first. If the columns are missing when an email is sent, it goes out with the
   sender's own address as Reply (the key is saved before sending, and a failed
   save falls back), so nothing is lost, but no reply is recorded either.
2. Add the reply domain to Resend **exactly as in section 2, with every record
   it lists**, for receiving and for sending both. Receiving needs the MX record;
   sending needs the others, because the forward to the staff member is sent
   FROM the reply address, and Resend refuses to send from a domain it has not
   verified. With only the MX record every forward is refused and retried until
   Resend gives up. Use a subdomain such as `reply.starcaster.pro` to keep it
   away from the main domain's mail. This is a browser login at the DNS host, so
   it is Dane's step; an agent session then checks it.
3. Resend's receiving webhook already points at
   `https://app.starcaster.pro/api/webhooks/resend/inbound`; nothing new there.
4. Set `CRM_REPLY_DOMAIN` and redeploy.

Not covered: only a reply sent to the CRM email's own Reply address is recorded.
The later back-and-forth between the staff member and the contact is not.
