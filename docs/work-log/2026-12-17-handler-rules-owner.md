## 2026-12-17 — Clean-up rules for imported text now belong to one project

The rules that tidy imported page text used to be one pool shared by every site, and any signed-in account could change them. Now each rule belongs to the project it was made in and only runs on that project's imports. Rules meant for every site are marked shared, and only a StarCaster owner or admin can make or change those. Deleting or switching off a rule now says so when it is refused. Search patterns are length-limited, a slow one is refused when saved, and one that runs too long on a page is skipped instead of freezing the import.

Needs one database file run (`docs/SQL/content_transform_handlers_owner.sql`); until then the app refuses to save rules rather than guessing.

**Review round 1 (same PR).** A rule that runs out of time is now skipped for the rest of that import, and each import has a total time cap for these rules, so a big import can no longer spend minutes inside one bad rule. The save-time check now also tries runs of the letters used in the pattern itself, so more runaway patterns are refused. The pattern is trimmed once, and the "run the database update" message appears only for a missing column.

**Review round 2 (same PR).** Ordinary rules no longer use up the import's time budget: only time a rule spends being slow counts, and the sandbox the rules run in is now reused instead of rebuilt for every call (about four times faster). If the budget does run out, the import logs it. Digit-run runaway patterns are also refused when saved.
