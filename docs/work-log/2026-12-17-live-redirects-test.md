## 2026-12-17 — Redirects saved on Settings > Projects > Redirects never work on a live client site: make the live site read the saved ones (#PR)

The ticket said the live site ignored redirects saved on the Redirects screen. Checking showed it does not: the live site runs `server.js`, which already looks up saved redirects before showing a page. The note in `server.js` calling that "local only" was wrong and is now corrected. A new test fails if the live entry point ever stops reading the saved redirects, so this cannot quietly break. Nothing visitors see changes.
