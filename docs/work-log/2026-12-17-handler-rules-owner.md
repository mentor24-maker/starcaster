## 2026-12-17 — Clean-up rules for imported text now belong to one project

The rules that tidy imported page text used to be one pool shared by every site, and any signed-in account could change them. Now each rule belongs to the project it was made in and only runs on that project's imports. Rules meant for every site are marked shared, and only a StarCaster owner or admin can make or change those. Deleting or switching off a rule now says so when it is refused. Search patterns are length-limited, a slow one is refused when saved, and one that runs too long on a page is skipped instead of freezing the import.

Needs one database file run (`docs/SQL/content_transform_handlers_owner.sql`); until then the app refuses to save rules rather than guessing.
