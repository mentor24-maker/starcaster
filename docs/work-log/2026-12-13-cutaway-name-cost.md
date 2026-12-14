## 2026-12-13 — List cutaway naming by name in each recording's AI cost

When the Studio worker proposes a name for a cutaway, that paid AI call was already counted against the right recording, but Show Calls listed it as the raw id "studio_broll_label". It now reads "Cutaway name", like the other three paid steps, and the AI Cost section of docs/STUDIO.md lists all four. Older calls get the new name too, because the name is looked up when the list is shown. A new test fails without the label and passes with it.
