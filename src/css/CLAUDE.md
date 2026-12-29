# src/css/ — stylesheet source of truth

This directory is the ONLY place CSS is edited. `public/styles.css` is
compiled from `main.css` by esbuild — after any edit here run
`npm run build:css` so your local app reflects it. Commit only the source
partial: `public/styles.css` is gitignored (Vercel/CI rebuild it).
Edits to `public/styles.css` directly are wiped on the next build; edits
here are invisible until you rebuild.

## STOP — never hand-edit `_builder-react.css`

It is committed to git and looks like any other partial, which is exactly
the trap. `scripts/extract_builder_css.mjs` **replaces the whole file**, so
a rule you add here survives until the next regeneration and then vanishes
— silently, because nothing tests CSS. Commit `2bd3018` deleted the CRM
modal styles that way and Contacts delete stayed broken for a month.

**Hand-written rules go in `_builder-react-overrides.css`**, imported after
it so they win. A `PreToolUse` hook now blocks the edit outright
(`scripts/hooks/block_generated_edits.cjs`), and `check_conventions.cjs`
blocks the commit as a backstop.

This warning lives here, at the top of the file you are told to read before
editing CSS, because the rule was already in `docs/MODULE_UI_DOCTRINE.md`
R2 and agents still fell into it repeatedly (operator, 2026-08-15) — the
doctrine is not what anyone reads at the moment they reach for a stylesheet.

## Alphire UX values: admin screens only

`public/styles.css` is also what clients' published sites load. The Alphire UX
base values live in `_alphire-admin.css` under `body.alphire-admin`, never in
the bare `:root`; `npm run check:alphire-ux` (in `verify`) fails otherwise.
Read `docs/ALPHIRE_UX.md` before touching a token.

## Two CSS traps that cost real time here

**An invalid value drops the WHOLE declaration, silently.**
`max-width: min(100%, max-content)` looks reasonable and is not legal — an
intrinsic keyword cannot go inside `min()` — so the browser discarded it and
the computed value was `none`. It read correctly in the diff, in review and in
the source, and did nothing (2026-08-17, the image never-upscale cap). If a
value is doing anything clever, read it back with `getComputedStyle` in a real
browser before believing it.

**One `animation-*` longhand applies to EVERY animation on the element.**
An element running two animations and given `animation-iteration-count: 1`
stops both. Give the longhand one value per animation, comma-separated, or the
second motion dies while the first keeps going. Same fact used deliberately:
one `animation-direction: reverse` turns a travel and its spin around
together. Worked example: `docs/IMAGE_EFFECTS.md`.

## Structure

- `main.css` imports every partial; new partials must be added there
- `_variables.css` — design tokens; always prefer `var(--ink-primary)`,
  `var(--border-strong)`, `var(--btn-bg)`, `var(--accent)`, `var(--bg-page)`
  over hardcoded colors
- `legacy.css` — old rules, including the real nav/menu styles (Top Menu
  hamburger collapse lives here, NOT in `_builder-react.css`)
- `_builder-react.css` — React builder editor + public-site module styles.
  **Read-only in practice** — regenerated wholesale, see the warning above
- `_builder-react-overrides.css` — where every hand-written builder rule goes
- Avoid `!important` (Alphire UX 10.2)

## UI standards: the Alphire UX rulebook

The admin screens' rules (buttons, titles, tabs, forms, messages, tables,
dialogs, colours) are the Alphire UX rulebook, not a list kept here. Cite a rule
as "Alphire UX 3.2". `docs/ALPHIRE_UX.md` says how each rule is met in StarCaster
and which check catches a slip (`npm run check:ui`, `npm run check:alphire-ux`).
The Builder's and clients' sites' own rules stay in `docs/UI_RULES.md` and
`docs/MODULE_UI_DOCTRINE.md`. The short copy that stood here was retired on
2026-12-27 (SC-1182) because a second wording of a rule drifts from the first.

Three things that are about CSS itself, not look, and so stay:

- Never give a button its own height or colour; take a kind (check `B2`).
- Admin values live under `body.alphire-admin`; clients' pages share this
  stylesheet and must not change.
- Say a new rule once, in the rulebook.
