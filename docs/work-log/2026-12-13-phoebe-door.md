## 2026-12-13 — Give Phoebe one keyed door into StarCaster (#1190)

Phoebe, Dane's assistant, now has one way into StarCaster instead of a new door for every job. She has her own key, kept in Doppler, and one list of the things she may do. Each thing on the list is off until Dane names it in a Doppler setting, so widening what she can do is one entry on one list.

The first two entries are reading the projects (id, name, domain) and setting a project's domain. The domain is saved through the same code the Projects screen uses, so the same checks apply, and a domain that another project already holds is refused by naming that project. Every call she makes, allowed or refused, is written to the activity log as "phoebe". Reading channels, posts and campaigns come later as more entries on the same list.

### Review fixes (send-back round 1)

Three things reviewers found, now fixed:

- **A client could learn another client's name.** The "domain already taken" message named the project holding it, and the Projects screen shares that code. Now only Phoebe's door asks for the name; the Projects screen gets the old generic sentence back.
- **The door had no speed limit.** It named a limit that did not exist, so nothing was limited. It now has one (20 calls a minute), since each call, refused or not, writes a log row.
- **"Set the domain" could also clear it.** An empty domain is now refused with a plain sentence; clearing would be its own ability, off by default.

Also: database error text no longer goes back to Phoebe; she gets a fixed sentence.
