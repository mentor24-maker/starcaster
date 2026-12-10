## 2026-12-10 — Keep client site admins signed in when the database stalls for a moment (#1157)

When the database was slow for a moment, a client signed in to their own
site's admin pages could be treated as signed out. The server now checks once
more and, if it still gets no answer, says "We couldn't reach the server to
check your sign-in. Please try again in a moment." Nobody is let in on a
failed check, and nobody is sent to the login page by one. This is the same
fix SC-979 made for the StarCaster sign-in.
