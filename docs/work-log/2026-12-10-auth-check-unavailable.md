## 2026-12-10 — Clients get thrown out to the login screen when the database stalls for a moment (SC-979)

**What happened.** Rich was working on Delray, got thrown to the login screen,
and every sign-in bounced him straight back. His sign-in was still good. The
app had treated "the database did not answer" the same as "you are not signed
in".

**What changed.** The two are now different answers. The server tries the
check twice; if it still gets nothing it says "try again", not "sign in". The
browser keeps you signed in and shows a notice. At start-up it retries a few
times, then says it could not reach the server and offers "Try again". A
missing or expired sign-in still goes to the login screen, and a failed check
never lets anybody in.

**Not covered.** The separate admin sign-in on a client's own web address has
the same weakness and needs its own fix.
