## 2026-12-24 — Add check:ai-metering and check:panels to npm verify

`npm run verify` now also runs `check:ai-metering`, the check that fails when
code calls an AI model without recording what it cost. Before, only GitHub
caught that, after the push. The copy of the command in CLAUDE.md matches.

`check:panels` deliberately stays out: it needs a real browser and a seeded
local app, which GitHub's checks do not have. `docs/LOCAL_DEVELOPMENT.md` now
says so in plain words.
