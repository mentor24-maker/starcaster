## 2026-12-16 — Tie each "Connect" to the browser that started it

Pressing Connect for Facebook, Instagram, X or Google Calendar now also leaves a short-lived cookie in the browser that pressed it, and the sign-in only finishes in a browser that still holds that cookie. A sign-in link passed to someone else no longer files their account under the first client's project. Google Calendar's "return to" address must now be one of the site's own addresses rather than anything the request claims.

Follow-up after review: the check used to be skipped when Connect was pressed from a client's own web address. Now every Connect is checked. The address it started on is remembered in the signed sign-in, the app's return address sends the browser back to that address, and the check happens there before anything is saved. That address is only followed when it belongs to the same site or is one of ours.
