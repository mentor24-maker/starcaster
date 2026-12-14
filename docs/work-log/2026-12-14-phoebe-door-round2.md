## 2026-12-14 — Give Phoebe one keyed door into StarCaster, round 2 (#1190)

Review found that "set a domain" could still clear a client's domain: text like
"https://" or "www." looks non-empty, but the store cleans it down to nothing and
saved that. The door now checks the cleaned value and refuses with a plain 400.

Also tightened: calls refused before the key is proven (wrong key, door closed)
are recorded in the activity log as "unknown" rather than "phoebe", since anyone
can make them; only the store's own written sentences reach Phoebe, never raw
database text; and the door counts only its own rate limit, since the main
dispatcher already counted the global one.
