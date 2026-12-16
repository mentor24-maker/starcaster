## 2026-12-15 — Fix Facebook, Instagram, X and Google Calendar sign-ins refused since Nov 30 (SC-1049)

Connecting a Facebook Page, an Instagram account or an X account sends the browser to the provider and back. The way back went to starcaster.pro, which a fence added on 2026-11-30 refuses, so no connection could finish for fifteen days. Dane added the app.starcaster.pro return addresses in the Meta and X consoles, changed `CONNECTIONS_OAUTH_ORIGIN` to `https://app.starcaster.pro` in Vercel Production and redeployed. X and Facebook then connected; Instagram made the round trip and was refused only by the app's own check that the account is a Business or Creator account.

The code change here is the record and the safety net. The comment in `lib/connections/contract.js` and section 6 of `docs/CUSTOM_DOMAIN_PUBLIC_SITES.md` said the old address was the right one, which would have sent the next session to switch it back. The built-in fallback address was the refused one too, and a test now holds it to a host the fence allows.

Google Calendar was never part of this: its Google sign-in app does not exist yet. That is SC-1050.
