# Google Calendar sign-in: the app a client connects through

**Last updated:** 2026-12-15 · **Set up:** 2026-12-15 (SC-1050) · **First real
connection:** not yet (waits on SC-1051)

A client connects their own Google Calendar from the Booking Manager. Every new
booking then goes on that calendar with a Google Meet link, and the times they
are already busy are hidden from visitors. To let a client sign in, Google needs
StarCaster to have its own **sign-in app** (Google calls it an OAuth client): a
record on Google's side that says who is asking and where to send the person
back afterwards.

The code shipped on 2026-11-24 (SC-913, pull request #1100). The sign-in app
did not exist until 2026-12-15, when Dane created it on SC-1050, "No client can
connect a Google Calendar in the Booking Manager: the Google sign-in app was
never created for the live site".

## 1. Where it lives

StarCaster has ONE Google Cloud project, and it has had it since July 2026. A
Google Cloud project is a container that holds one product's Google sign-ins
and keys.

| | |
|---|---|
| Project name | **Starcaster** |
| Project id | `starcaster-498505` |
| Owned by | the Google account that holds StarCaster's Drive sign-in (not written here; this repository is public) |
| Also holds | the Drive sign-in (`GOOGLE_DRIVE_*`), the YouTube key, the Gemini key |

**Do not create a second project, and do not use another product's.** See
section 6 for what happens otherwise.

Every link handed to Dane for this console ends in
`?project=starcaster-498505`, so it opens on the right project whatever he was
looking at last:

- Sign-in clients: `https://console.cloud.google.com/auth/clients?project=starcaster-498505`
- Audience: `https://console.cloud.google.com/auth/audience?project=starcaster-498505`
- Google Calendar API: `https://console.cloud.google.com/apis/api/calendar-json.googleapis.com/metrics?project=starcaster-498505`

## 2. What it is set to

Read off Dane's screens and the client's downloaded file on 2026-12-15.

| Setting | Value | Why it matters |
|---|---|---|
| Google Calendar API | Enabled | Without it every calendar call is refused |
| Client name | StarCaster Calendar | A label for us only |
| Client type | **Web application** | A Desktop client has no return addresses at all and cannot be used |
| Authorized redirect URI | `https://app.starcaster.pro/api/connections/google_calendar/callback` | The one address Google will send a person back to. It must match what the live site sends, letter for letter |
| Authorized JavaScript origins | empty | Not used |
| Publishing status (Audience page) | **In production** | See below |
| User type | External | Anyone with a Google account, not only one organisation |
| User cap | 100, of which 2 were used on 2026-12-15 | See below |

**"In production" is the setting that matters most.** Google's rule for an app
that asks for calendar access:

- In **Testing**, only people added by hand as test users can connect, and
  Google cancels each connection after seven days. A client would have to
  reconnect every week.
- In **In production** without Google's review, anyone can connect. They see a
  warning screen first (section 4), and connections last.

The project was already In production because of the Drive sign-in. Never press
**Back to testing** on that page: it would put every client's calendar on the
seven-day clock.

**The 100-user cap is for the life of the project and cannot be reset.** Each
Google account that connects counts once. Past 100, Google's review
(verification) is required. Dane went ahead without the review on SC-1050
(2026-12-15), on the agent session's recommendation, the same way Instagram
runs on Meta's tester mechanism. Revisit well before the count gets near 100.

The return address follows `CONNECTIONS_OAUTH_ORIGIN`, which is
`https://app.starcaster.pro` in production. It has to be a system host:
`lib/clientDomainApiFence.js` refuses `/api/` calls on any other host.

## 3. The two settings, and where they are kept

`lib/googleCalendar.js` reads two environment variables. Without them it
answers "Google Calendar is not set up on this Starcaster server yet".

| Name | What it is | Secret? |
|---|---|---|
| `GOOGLE_CALENDAR_CLIENT_ID` | The sign-in app's public id | No. It travels in the address bar of every sign-in |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | The sign-in app's password | **Yes** |

Both are in **Doppler `prd`** and in **Vercel Production**. Those two stores do
not sync (`docs/DOCTRINE.md` §4.5), and Vercel only reads a variable when it
builds, so a change needs a redeploy before the live site has it.

They are deliberately NOT the Drive app's variables (`GOOGLE_DRIVE_*`). Those
belong to StarCaster's own Drive, and borrowing them makes a calendar sign-in
fail with a Google error about a return address.

The code asks for four permissions at sign-in: `openid`, `email`,
`calendar.events` and `calendar.freebusy`. The **Data Access** page in the
Google console, which lists permissions, was left empty on purpose. That list
is what Google reads when the app is submitted for review; it also shares its
settings with the working Drive sign-in. **Not yet proven:** that a connection
works with the list empty. If the first real connection is refused over
permissions, that page is the first place to look.

## 4. What a client sees when they connect

1. On the Booking Manager, in the card headed **Google Calendar**, they click
   **Connect Google Calendar**.
2. A Google window opens and they pick an account.
3. Google shows **"Google hasn't verified this app"**. This is expected until
   the app is reviewed. They click **Advanced**, then the link that starts
   "Go to" and ends "(unsafe)".
4. Google lists what StarCaster is asking for. **If there are tick boxes beside
   the calendar lines, every one must be ticked**, or the connection is made but
   cannot write events. Then **Continue**.
5. The window closes and the card says "Google Calendar is connected", with the
   account's email.

Two failures and what each means:

| What they see | Cause |
|---|---|
| The card says "Google Calendar is not set up on this Starcaster server yet" | The live site is not reading the two settings: missing in Vercel, or saved after the last build |
| A Google page: **Error 400: redirect_uri_mismatch** | The return address the site sent is not the one registered on the client (section 2) |

## 5. Doing it again: who does each step

For a new client secret, a second environment, or a rebuild from nothing. Dane's
steps need his browser login or handle a real secret value. An agent session
does the rest and reads each one back.

| Step | Who | Notes |
|---|---|---|
| Open the Starcaster project with a `?project=starcaster-498505` link | Dane | If Google says no access, he is signed in to another Google account: the round photo at the top right switches it |
| Check Google Calendar API reads Enabled, and Audience reads In production | Dane, by screenshot | Nothing secret is on these screens |
| Clients, **Create client**, type Web application, add the redirect URI | Dane | |
| Click **Download JSON** in the box that appears | Dane | Treat the secret as shown once. The file in his Downloads folder is the backup. No screenshot of this box |
| Check the downloaded file: type `web`, the right project, the right redirect URI | Agent session | Read the file's field names and the redirect URI. Never print `client_secret`; compare it inside a shell variable |
| Put `GOOGLE_CALENDAR_CLIENT_ID` into Doppler `prd` and Vercel Production | Agent session | It is not a secret, so the command line may set it |
| Enter `GOOGLE_CALENDAR_CLIENT_SECRET` in Doppler `prd` | **Dane, on the Doppler dashboard** | A real secret value, and `doppler secrets set` prints what it saves (`docs/DOCTRINE.md` §4.1). Name in the left box, secret in the right; the name box is never hidden |
| Check Doppler's value equals the downloaded file's, and that it is not sitting in any setting NAME | Agent session | Inside shell variables, printing only "identical" or "different" |
| Copy the secret from Doppler into Vercel Production, stored as Sensitive | Agent session | By a pipe that shows nothing (`docs/DOCTRINE.md` §4.5) |
| Redeploy production and confirm the new build serves `app.starcaster.pro` | Agent session | The build must start AFTER both settings were saved |
| Connect a calendar and make a test booking | Dane | His browser login (section 4) |

On 2026-12-15 this took Dane two actions he could not have delegated: creating
the client, and one paste into Doppler.

## 6. The trap: the console opens on another product's project

Dane's Google console opens on whichever project he used last. On 2026-12-15
that was Cassidy's, shown as "Phoebe" in the box beside the words "Google
Cloud". The ticket's instructions said to create a project and set up calendar
access, and named no project. He had already added the calendar permissions,
in Cassidy's project, and reasonably believed the job was done. The ticket also
told him to create a StarCaster project when one had existed since July.

- Cassidy's sign-in client is a Desktop client. It belongs to Cassidy and must
  not be reused or edited for StarCaster.
- Before sending Dane to any provider's console, find out what already exists.
  The Drive sign-in's client id starts with the project's number, which is how
  an agent session confirmed the Starcaster project without seeing inside
  Google.
- Hand him a link that names the project, and tell him what the box at the top
  should say.

## 7. What is not proven yet (as of 2026-12-15)

- **No real connection has been made.** Everything in sections 1 to 3 was read
  back, but nobody has clicked Connect, because **no live site has a Booking
  Manager page**. The page is created when a site's admin area is first set up,
  and the two sites with an admin area (Marinoff & Associates, Delray Beach
  Tennis Center) were set up before the Booking Manager existed. That is
  SC-1051, "Clients cannot open the Booking Manager: sites whose admin area was
  set up before it shipped never got the page or its menu link".
- **Dane chose where it starts** (SC-1051, 2026-12-15): his own site, Dane of
  Earth. Not Marinoff, not Delray.
- **A test booking with a Meet link** has not been seen on a calendar. SC-1050
  stays open until it has.
- The Booking Manager module is in the Builder's module list (group Admin,
  label Booking Manager). Whether its Connect button works from inside the
  Builder on `app.starcaster.pro`, or only on the published page behind a site
  admin sign-in, has not been checked.
