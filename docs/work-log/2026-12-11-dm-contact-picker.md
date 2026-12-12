## 2026-12-11 — Build a basic contact picker to generate a DM list (#1174)

Starcaster now has an **Engage › DM list** screen. You load the people you are connected to on LinkedIn, X, Bluesky and the rest from each platform's own export file (the platforms do not let any app read a connections list directly), scroll through them, tick the ones you want to message, and copy or download the ticked list. Importing the same file twice adds nobody new and never un-ticks anyone. Nothing is sent from here; you send the messages yourself.

It needs one database file run on production first: `docs/SQL/social_contacts_setup.sql`.
