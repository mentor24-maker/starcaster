## 2026-12-16 — Show names as plain text in the older admin screens

Four of the older admin screens (the generation history list, the asset
associations panel, bulk resize and the CRM contacts screens) now show names and
labels as plain text instead of building them straight into the page. Web
addresses placed in those screens are only accepted if they are normal
`http(s)` or our own paths. A shared helper (`App.escHtml`, `App.safeUrl`,
`App.safeId`) lives in `core.js`.

A new check, `npm run check:innerhtml`, counts the places in `public/js/` that
still put an unescaped value into the page and fails if any file gets more than
the recorded count, so the problem cannot quietly grow. It is part of `verify`.
The remaining older places are recorded in `scripts/innerhtml-escape-baseline.json`
and can be cleaned up screen by screen.

Follow-up after review: the video screen's title and embed address now show as text; more old admin screens (video references, CRM form list, promo fields, personas) show typed values as text. The guard check now also looks at values built into `...Html` variables, `insertAdjacentHTML` and `outerHTML`, and the tests render the real screen code instead of matching text.

Second follow-up after review: the guard check now also catches values pushed into a plain list and joined later, a `map` stored in a variable and joined later, and `insertAdjacentHTML` with a variable position. It can list every remaining place (`node scripts/check_innerhtml_escape.cjs --list`). Many more old screens (settings, contacts, connection reports, the template builder's form and email previews) now show typed values as text. The old landing-page preview in the template builder is cleaned in one place before it is shown, so script, frames and event attributes in it are removed. A pasted-in picture still shows in the video reference panel (png, jpeg, gif, webp only). Opened Assets and CRM in a real browser on the local app: the hostile name showed as text and nothing ran.
