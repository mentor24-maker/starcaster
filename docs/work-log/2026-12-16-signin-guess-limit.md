## 2026-12-16 — Nothing limits password guessing on either sign-in (#PR)

Both sign-ins (StarCaster's own, and a client site's admin area) now count
wrong passwords per account and per internet address, in the shared database
counter. After five wrong passwords an account is locked for fifteen minutes
and even the right password is refused, with a message saying how long to
wait. A client site's sign-in now only accepts the project that belongs to the
address the visitor came in on, the same rule the forgot-password page uses.
Failed and refused sign-ins are written to Observe's usage log. An address with
no account now takes as long to answer as a real one.
