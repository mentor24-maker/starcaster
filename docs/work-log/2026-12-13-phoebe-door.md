## 2026-12-13 — Give Phoebe one keyed door into StarCaster (#1190)

Phoebe, Dane's assistant, now has one way into StarCaster instead of a new door for every job. She has her own key, kept in Doppler, and one list of the things she may do. Each thing on the list is off until Dane names it in a Doppler setting, so widening what she can do is one entry on one list.

The first two entries are reading the projects (id, name, domain) and setting a project's domain. The domain is saved through the same code the Projects screen uses, so the same checks apply, and a domain that another project already holds is refused by naming that project. Every call she makes, allowed or refused, is written to the activity log as "phoebe". Reading channels, posts and campaigns come later as more entries on the same list.
