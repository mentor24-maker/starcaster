## 2026-12-23 — Add a check that outbound fetches use the safe guard

Our server has a guard (`lib/safeFetchUrl.js`) that refuses to open web addresses pointing inside our own network. Only a handful of files used it, and nothing stopped a new file from opening a visitor's address without it.

A new automatic check, `npm run check:safe-fetch`, now reads every server file that opens a web address. Each one must be the guard itself, sit on a reviewed list of files that only talk to fixed provider hosts, or sit on a named "waiting" list of files that still open a user's or a stored record's address without the guard. A new file on none of those fails the check, and so does a list entry for a file that no longer exists or no longer opens an address. It runs in `npm run verify` and in CI. No existing code was changed; the 25 waiting-list files are the follow-up work.
