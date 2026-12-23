## 2026-12-22 — Let Phoebe send captured activity items to Starcaster (#1309, review fixes)

Review found three problems in the new `project.activity.add` ability, and this fixes them.

- A tag could land on an item the answer said was refused (for example one with a bad kind, but a URL already in the list). Tags now go only on items the store accepted.
- A batch that stopped part-way used to say "nothing saved" even when 100 rows were. The answer now says how many went in and that sending the same batch again is safe.
- Raw database error text could reach Phoebe and the log. Only the store's own written refusals are passed on; anything else becomes a fixed sentence.

Also: one call may use at most 50 different tag names, a tag name that looks like an id is refused, and the handler moved into `lib/phoebeActivityAdd.js` so `routes/phoebeDoor.js` stays under its 400-line cap.
