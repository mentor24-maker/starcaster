# Alphire UX in StarCaster's admin screens

StarCaster's admin screens (the app a signed-in person uses) take their base
sizes and colours from the Alphire UX set, so they match the other Alphire
apps. **Clients' published sites, the Builder's preview of a page, and the
About and Explore pages do not change.** Cite a rule as "Alphire UX 2.4".

The rulebook lives in the private `alphire-ux` repository. This repository is
public: do not copy the rulebook's text or files here, and do not paste a key
into code, a pull request or the work log. What is recorded here is only the
numbers the browser already receives in `styles.css`.

## Why there is a fence

`src/static-pages/site.html`, which draws a client's published pages, links the
same `/styles.css` as the admin shell. A value changed in the bare `:root`
reaches live client sites. So:

- `src/layout.html` puts the class `alphire-admin` on `<body>`. Nothing else
  does: not `site.html`, `builder-preview.html`, `about.html` or `explore.html`.
- Every Alphire value is set in `body.alphire-admin` in
  `src/css/_alphire-admin.css`, never in `:root`.
- The bare `:root` in `src/css/_variables.css` keeps today's values for
  published pages.
- Inside the admin shell the Builder draws a published page
  (`.builder-public-site`). The bottom of `_alphire-admin.css` hands that
  element today's values back, and sets names that did not exist before to
  `initial` ("never defined"), so a client's page looks the same in the
  Builder as on its own address.

## Where the values live

| What | Where |
|---|---|
| The recorded Alphire set (commit, SHA-256 of its `css/tokens.css`, every value) | `scripts/alphire-ux.lock.json` (written by a script, never by hand) |
| The admin values | `src/css/_alphire-admin.css`, under `body.alphire-admin` |
| Today's values for published pages | `src/css/_variables.css` `:root`, unchanged |
| The check | `scripts/check_alphire_ux.cjs`, run as `npm run check:alphire-ux` and inside `npm run verify` |

`check:alphire-ux` fails, naming the value, when: an admin value differs from
the lock; the lock was edited without its fingerprint; an Alphire value is set
anywhere but `body.alphire-admin` (or the `.builder-public-site` hand-back);
the bare `:root` stopped keeping a published value; `.builder-public-site`
does not hand a value back; or a published page carries the class. When a
checkout of `alphire-ux` is on the machine it also proves the lock is the real
file at that commit; on CI, which has no access to the private repository, it
compares the stylesheet with the lock only (it says so).

## What changed for the admin screens

- Darker grey words: `--ink-muted` is `#5f6e85` (was `#94a3b8`).
- The selected tab is `--tab-selected` `#0a74bd` (was `--primary-color`
  `#0b82d4`). `_tabs.css` reads `var(--tab-selected, var(--primary-color))`, so
  anywhere the new name is not defined the old colour is used.
- Button heights are written `32px` and `24px` (the same size as the `2rem`
  and `1.5rem` before, when the page's text is 16px).
- The three box widths `--field-w-number`, `--field-w-short` and
  `--field-w-long` now include the 2rem of padding. The rules that used to add
  it (`_forms.css`, `_outreach-wizard.css`, `_builder-react-overrides.css`)
  keep doing so for pages without the class, and take the token as it is under
  `body.alphire-admin`, so no box grows twice.
- About 25 names that did not exist are added (`--font-sans`, `--tab-selected`,
  `--message-*`, `--table-*`, `--radius-sm`, `--icon-btn-size` and the rest).
  `--radius-sm` was already used in `legacy.css` while undefined, so the boxes
  that name it now get their 4px corner on admin screens.
- `--field-pad-y` and `--table-head-pad-y` already held the Alphire text.

## Buttons (Alphire UX 3, SC-1173)

Every button on an admin screen is `btn` plus at most one kind: white (`btn`),
blue `btn-primary` (the screen's one main action), green `btn-save` (saves,
updates, approves) or red `btn-danger` (removes). Two sizes: normal 32px and
`btn-sm` 24px. `btn-ghost`, `white-btn` and `secondary-btn` are gone from
admin screens; "Update ..." buttons and Approve buttons are green. Icon-only
buttons (`btn tiny-btn icon-btn`) are square, 32px (24px inside a table row),
and carry an `aria-label`; the rules are at the end of the button system in
`legacy.css`, fenced to `body.alphire-admin` and kept off `.builder-public-site`.

**The check:** `npm run check:ui` rule **B2** (`scripts/check_ui_doctrine.cjs`)
fails, naming file and line, on a button that is not `btn`, uses a retired
class, carries two kinds, has its size or colour written inline, or has no
words and no `aria-label`. It reads three ways a button is written: a
`<button>` tag in `src/pages/**`, `src/layout.html`, `public/js/*.js` and the
React admin panels (the folders named in `B2_REACT_ADMIN_DIRS`); a button made
in code with `document.createElement('button')`, judged by the class it is
given; and the icon-only case. A button that is truly none of the four (a tab,
a chip, a picture tile, the top bar) is a named exception:
`data-btn-exception="<reason>"` (or `btn.dataset.btnException` in code) or an
entry with a reason in `B2_EXCEPT`. The Builder's own editor
(`components/builder/**` and the `builder-*.tsx` files beside it) keeps its own
button families and is not judged by B2. B2 also reads the stylesheets: a
class worn beside `btn` may place and size its button but may not set a fill, a
colour, a border colour or a disabled fade (the rule that repainted Close black
and Select navy after two earlier passes); a class whose paint is the point
goes in `B2_EXCEPT` or `B2_PAINT_OK` with its reason. Buttons that remove things are red
(`btn-danger`); a button that switches a view shows it is on with
`aria-pressed`, not with blue.

The `.btn-ghost` CSS alias stays for the Builder preview of a client's page
(`components/builder-template-preview.tsx`), which is not admin chrome.

## Titles, headings and tabs (Alphire UX 4 and 5, SC-1174)

Every admin screen has one title row: an `<h1>` with the screen's plain name
("Settings", not "Contacts: Settings"), its buttons on the same row at the
right, and at most one sentence of 150 characters or fewer under it
(`.page-heading-desc`, `--ink-secondary`). Where a screen sits inside another,
a trail above the title names the parent: `<div class="page-heading-title">`
holds a `<nav class="page-trail">` and the `<h1>`. The parent in a trail is a
`page-heading-back-link` where the screen has a way back to it (the old title
carried that link). A screen that does not nest has no trail. Code that sets a
title while the app runs calls `App.setPageTitle(heading, title, trail)`
(`public/js/core.js`) instead of writing "Parent: Child".

Under the title there are three heading levels, in `_typography.css`: `<h2>` a
column or card title (`--text-xl`, 800), `<h3>` a section (`--text-lg`, 700),
`<h4>` a sub-section (`--text-base`, 700). A bare `<h3>` used to be 24px, the
same as the title. These rules are fenced exactly like the values above:
`:where(body.alphire-admin)` and `:not(:where(.builder-public-site *))`, kept at
the weight of a bare element selector so a heading with a class of its own
still wins. A published page keeps today's sizes (measured: h1 to h5 are
identical to `main`'s on a published page and under `.builder-public-site`).
Places that draw a client's content INSIDE the admin carry no
`.builder-public-site`, so the same four rules skip them by their own class:
`.client-page-preview` (the Theme Wizard's preview, and in `builder.html` the
landing-page preview, visual editor, thank-you, form and email preview boxes;
a form preview counts as client content because the client's visitors see that
form; the Builder > Forms preview card), and the wrappers around every module the
Builder canvas draws (`.builder-module-preview-button`, and each table cell's
`.builder-table-cell-module-preview`), fenced once at the wrapper so a new module
type is covered without its own rule. `.builder-module-preview-paragraph` also stays,
`.builder-richtext-editor` (the older rich-text editor) and
`.builder-rich-text-content` (the newer one). A new place that draws a client's
content inside the admin needs one of these, or its headings shrink (a blog
list title read 20px there against 38px on a published page). The test
`scripts/builder/adminHeadingFence.test.js` fails if any loses it.

No spaced capitals and no pill as a heading (4.5). Tabs take the shared look
(`.tab-bar` / `.tab-btn`, `_tabs.css`) with `role="tablist"` / `role="tab"` and
`aria-selected` (5.3); a view switch drawn as buttons (Assets > Fonts, All Fonts
and Favourites) is a tab bar.

**The check:** `npm run check:ui` rule **H1** (`scripts/check_ui_doctrine.cjs`)
fails, naming file and line, on a screen title that is an `<h2>` in a
`.page-heading-row`, a title written "Parent: Child", a title in capitals, or a
line under the title over 150 characters. It reads `src/pages/**`,
`src/layout.html` and the markup `public/js/*.js` builds.

Not changed on purpose: the pop-up on Builder > Pages > Populate from Web that
shows a crawled page (`#builderAcquiredContentBody`; outside content shown for
reading, not a client's design, so it takes the admin sizes), the Builder's Thank You preview (a client's page
design, drawn at its own size), and the Project Admin sign-in card, whose
one `<h1>` is the card's heading at 20px.

## Settled later, not here

(Superseded by the table at the end of this file, SC-1182: the series is finished and what is left is listed there.)

- `legacy.css` loads last and has a `:root` that sets `--border` (`#0f4f8f`) and
  `--muted` (`#445465`). Alphire UX says those two values go (Appendix B). They
  are kept for now because removing them repaints most admin borders and
  muted text, which this ticket does not do ("no button, title, form or table
  gets a new design"); a later ticket in the series replaces their uses.
- Renaming old names to the Alphire ones (`--primary-color`, `--text`,
  `--btn-flat-ink` and the rest of Appendix B) follows screen by screen, in the
  later tickets of the series that restyle each area (buttons, headings and
  tabs, forms, messages, tables, dialogs); the last ticket checks that none is
  left. Only `--tab-selected` is renamed here. The old names remain as aliases
  while the Builder or a published page reads them.
- What an admin user sees from this ticket alone: the selected-tab blue
  changes. Buttons stay 32px (the old 2rem equals the new height) and most grey
  text does not change, because the admin screens read `--muted`, which
  `legacy.css` still sets (above). Darker grey text arrives with the ticket that
  replaces `--muted`.
- A published-module rule that reads `--ink-muted` (event calendar, CRM form
  placeholder) draws slightly darker inside the Builder's editor than on the
  live site, because the editor sits inside the admin shell.

## Taking newer values

1. Update the `alphire-ux` checkout (`~/WebApps/alphire-ux` on the Mini, or set
   `ALPHIRE_UX_DIR`).
2. `node scripts/check_alphire_ux.cjs --update` re-records the lock from its
   `HEAD`.
3. `npm run check:alphire-ux` now names each value the admin screens still
   have wrong. Fix them in `_alphire-admin.css` (new name or changed value),
   keeping the fence above, and add a `.builder-public-site` hand-back for any
   new name.
4. Compare a published page and the Builder's preview with `main`
   (`getComputedStyle` on each shared name) before shipping: merging deploys
   to production.

## Forms (Alphire UX 6, SC-1175)

Done so far: CRM, Contacts, Segments and Settings (SC-1175); Messaging and
Campaigns (SC-1176, below); every other admin screen got its labels in SC-1177 (end of this section).

- A screen opts in with the class `alphire-forms` on its `<section>` (the
  `src/pages/crm.html`, `contacts.html` and `settings.html` sections all wear
  it). Every rule is in `src/css/_forms.css`, under
  `body.alphire-admin .alphire-forms`, so a published page, the Builder
  preview and the About and Explore pages, which carry neither class, measure
  exactly as on `main`. The reason is `legacy.css`: it gives every `input`,
  `select` and `textarea` `width: 100%`, and a bare change there would reach
  clients' forms.
- **Labels** (6.3): `--text-sm`, weight 600, left-aligned, the grid's label
  column `minmax(--field-label-min, max-content)`, at most `--field-label-max`.
  Covers `.standard-form-grid > label`, `.form-group > label`,
  `.form-row > label` and `.form-field-above > label`.
- **Boxes** (6.4): a text box or list is `--field-w-short`, a textarea, web
  address or email `--field-w-long`, a number `--field-w-number`, always with
  `max-width: 100%`. A box in a table cell fills its cell. A `field-w-*` class
  on one box still wins. Checkboxes, radios, sliders, colours and file
  pickers are not sized.
- **Label wrapping** (6.10): `data-label-wrap="one-line | two-lines |
  shortened | free"` on a screen or a form; none set means `two-lines`.
  `shortened` ends with an ellipsis, which cannot yet drop whole words.
- **Inline widths and colours** on these screens became classes in the same
  stylesheet (`form-block-short`, `form-block-wide`, `form-block-divided`,
  `table-empty-cell`, `meta-error`, ...). Left on purpose: the colour a CRM
  form swatch shows and the width a client chose for a form preview, both of
  which are the client's value, not admin chrome.
- **The check:** `npm run check:ui` rule **F1** (`scripts/check_ui_doctrine.cjs`)
  fails, naming file and line, on a box with no `<label for>`, no wrapping
  `<label>` and no `aria-label`. It covers every page, every script and every
  React panel; see "The rest of the admin screens" below for what it reads.
  "Every page" includes `src/layout.html` (sign-in, pop-ups) and `src/pages/builder/`.
  An empty `aria-label` counts as none, and an id two boxes share does not count as
  tied to a `<label for>`. `gallery-media-filter-bar.tsx` and
  `reminder-criteria-editor.tsx` are read as Builder files (rule 11.1): only
  Builder panels import them.

### Box widths reach only checked layouts (SC-1175, plan A)

The three box widths are not applied to every box on a screen that wears
`alphire-forms`. They apply only inside a layout that has been moved to the new
look and opened in a browser: `.standard-form-grid`, `.form-field-above`,
`.form-field-stack` and the Project Details `.labeled-form .form-row`. A box
anywhere else keeps the width `legacy.css` gives it until its form is moved
into one of those layouts and looked at. Four review rounds each found a screen
that only lined up because its boxes were 100% wide (CRM Edit Contact History
and Email, Settings Invitations, Follow-ups, Contacts filters); this keeps the
rule from reaching a form nobody has opened. To bring a form in, wrap it in one
of the layouts above, give the box a `field-w-*` class if it is not short, then
open it at 1440 and 1024.

Two known exceptions, both looked at and kept on purpose (SC-1175, round 5):

- The **Setting** list on Contacts, Settings is 256px wide where `main` has
  598px. It sits in a `.form-row` the layouts above reach, holds four short
  words, and reads fully at that width.
- A CRM **Number** field on Add and Edit Contact gets `field-w-short`
  (`public/js/crm.js`, `openAddEditContact`), because a value such as
  `12500000` is cut off in the six-character box the number rule gives.

### Messaging and Campaigns (SC-1176)

- **Every box has a label** (6.1), and `npm run check:ui` rule **F1** now
  enforces it on `messaging.html` and `campaigns.html` as well. A box that had
  only placeholder text (Articles, Reports, White Papers, eBooks, the Content
  Formats form, the content creators and editors) sits in
  `<label class="field-labelled"><span class="field-labelled-text">Name</span>box</label>`:
  the name above the box, always visible. The box keeps its `name` and `id`, so
  what is saved is unchanged; `scripts/builder/messagingFormLabels.test.js`
  pins every form's field names against `main`'s.
- A box in a table's filter row is named by its column heading and carries an
  `aria-label`; so do the tick boxes and quality lists a script adds to a row,
  and the search boxes in the Hashtags and image pickers (`public/js/messaging.js`).
- The `<strong>X:</strong>` labels became plain labels at normal weight. No
  label rule reaches the Create Content form, so its "Saved Prompt (Optional)"
  captions take the same size and weight as its other labels
  (`#messagingCreateContentForm .field-labelled-text` in `_forms.css`).
- **Widths (plan A, as on SC-1175): only checked forms are narrowed.** Two
  forms wear `alphire-forms` and so take the three box widths: the Tweet
  creator (`#messagingTweetsWorkspace`) and Edit Tweet
  (`#messagingTweetsEditPanel`), both looked at at 1440, 1024, 768 and 375.
  Every other Messaging and Campaigns form keeps its present width and look
  (Articles, Posts, Pitches, Headlines, Sub-headings, Taglines, Reports, White
  Papers, eBooks, Descriptions, Transcripts, Calls to Action, Content Formats,
  Create Content, Hashtags, Topics, Tags, Create/Edit Campaign); it gets a
  label and nothing else. Moving one over means giving it a checked layout
  and opening it at four widths.
- A label inside a `.page-heading-actions` row (Set Quality) lets that row
  wrap rather than adding width.
- **Create Campaign had its Lead Magnet row twice**, both selects with
  `id="campaignLeadMagnetSelect"`. The script reads the first (the pick-list
  with its search box, which `campaigns.js` fills); the plain second one was
  never read and is removed.

### The rest of the admin screens (SC-1177)

**Labels (6.1).** `npm run check:ui` rule F1 reads every page under
`src/pages`, every hand-written file in `public/js` except the Builder's, and
every React panel under `components` except the Builder's. A box passes only
when **that box** carries an `aria-label`, is inside a `<label>`, or is tied to
a `<label for>` by its id; a label on a neighbouring box does not count. It
reads boxes made with `document.createElement` (with or without `const`; the label must be on that variable, or its `for` must carry the same value as the box's `id`; a table cell named "label" is not a label),
with the shared `h('input', ...)` helper, written inside `innerHTML` strings,
and in JSX. `scripts/builder/uiDoctrineBoxLabels.test.js` pins each case.
Where a visible label already sits beside a box it is linked with `for` and
`id`, not repeated in an `aria-label`, so a click on the label reaches the box.

**Widths (plan A).** These forms were moved onto the checked layouts and opened
at 1440, 1024, 768 and 375 beside `main`. A section or a form wrapper wearing
`alphire-forms` is how a form is moved; a form nobody opened does not wear it.

| Form | How | Checked |
|---|---|---|
| Assets: Edit Category | page wears `alphire-forms` | 1440 1024 768 375 |
| Assets: Create Category | wrapper | 1440 1024 768 375 |
| Assets: Add Asset | page wears `alphire-forms` | 1440 1024 768 375 |
| Assets: Google Drive import | wrapper | 1440 1024 768 375 |
| Channels: Edit Channel | page wears `alphire-forms` | 1440 1024 768 375 |
| Channels: Create Channel | wrapper | 1440 1024 768 375 |
| Acquire, YouTube: Add Topic, Edit Topic, Bulk Edit, Edit Run | page wears `alphire-forms` | 1440 1024 768 375 |
| Acquire: Settings (ban reasons, Website Search Defaults) | page wears `alphire-forms` | 1440 1024 768 375 |
| Acquire, Web: Website details, peer site form | wrapper | 1440 1024 768 375 |
| Acquire, Reddit: Thread Discovery | wrapper | 1440 1024 768 375 |
| Acquire, BlueSky posting | wrapper | 1440 1024 768 375 (Post URL takes the long width, 48ch) |
| Training, Context: the filters | wrapper | 1440 1024 768 375 |
| Admin: Add User, Edit User | page wears `alphire-forms` | 1440 1024 768 375 |

**Left alone, with the reason.** Their boxes keep today's width.

- Acquire, Reddit "Reddit Acquire", X, YouTube "Advanced Workflow", the YouTube
  and Reddit hero forms: built in `.grid-form` rows with inline widths, not a
  checked layout; each needs its markup rewritten first.
- Training, Context top box (Direct Reply Prompt Modifier): a full-width writing
  box by design; the narrowed label would wrap its hint.
- Polls: Create and Edit Poll, Import: modal dialogs 600px wide, whose boxes
  fill the dialog; 600px is what they get. (Create Poll does not open from the Polls
  page today: the script finds the copy of the dialog inside a hidden screen. Not
  part of this ticket.)
- Contacts-style tables and filters on these screens: labels are done, widths
  are not.
- React panels, each opened at 1440 and 375 (no box runs off the page at either):
  Substack Miner (560 / 126 / 178 wide), Fonts (161 / 560 / 517), Reddit
  comments, YouTube outreach and Substack Notes (one 560 box each), DM list
  (220), Invitations (**moved**: `form-field-above`, 516 for the email and 274
  for the pick-lists, from 1310). The others use their own panel classes at
  sizes already inside the ladder, so they are left. **Not opened**, because
  nothing shows without data or a click: Outreach wizard, Context library, AI
  keys and provider, AI quota, Connections, AI spend.
- Forms that only open with data in them (an open contact, a sent invitation):
  not opened here. Admin's user rows are covered under "Checks widened here".

Already wide at 375 on `main` and unchanged: the Channels page and the Asset
Categories page scroll sideways at 375 because of the list beneath the form.

## Messages (Alphire UX 7, SC-1178)

One script owns showing, keeping and taking back a message: the strip's own,
`App.components.Toast` in `public/js/components.js`. A screen never keeps a
copy of that. The check `[M1]` in `scripts/check_ui_doctrine.cjs` fails the
commit if a script or panel draws its own strip, or if a React panel calls
`App.notify` itself; panels go through `components/admin-messages.ts`.

- **A message names its action with an id**, and is taken back by that id,
  never by its words (two screens can fail with the same words).
- **An error that names its action is never lost.** If another message takes
  its place, it waits and comes back when that message closes, or, when the
  caller gave an `anchor`, is written again in red beside it. It leaves only on
  its ×, when the same action is tried again, or when another screen opens.
  **An error with no action id is the exception:** it has nothing to be taken
  back by, so the next message replaces it for good (holding it would bring a
  fixed failure back after the retry worked). Give every error an id.
- **A list that fails to load** says so on the same strip, once, until the
  person acts (SC-1183). The helpers are in `public/js/core.js`:
  `App.ui.loadStart(key)` before the request, then `loadOk(read)` or
  `loadFailed(read, words)`. The key names the thing read (`load:topics`),
  never the words. Every failed read on a screen shares ONE line: one failure
  says its own words, several say how many and name each. Rules, each with a
  test in `scripts/builder/loadErrors.test.js` that runs the real scripts:
  1. The line belongs to the screen open when the read STARTED; if the person
     left (or switched project) before it failed, nothing is written. Start
     the read BEFORE the request, never in the catch. A read the screen makes
     by itself (`implicit`) never takes back an earlier entry; a read that
     works takes back only its own; a person trying again takes back theirs.
  2. YouTube Comments reads its video list and its queue as one read and says
     one line; Refresh Queue takes it back by trying again, and says
     "Refreshed" only when both lists were read.
  3. Contacts, segments and campaigns each have their own key, all named on
     one line when they fail together.
  4. A read on a timer (`background`) writes a line once and never clears or
     repeats one; only a person's read, a retry, or leaving the screen does.
  5. A list that was not read changes nothing on screen: a failed read after a
     save does not put the old schedule back over the one just saved.
  6. After a project switch a failed read empties the lists (the other client's
     rows never stay), a late answer for the old client changes nothing, and
     the empty queue says it could not be loaded.
  A screen that joins a read another screen started (the topics list) says so
  itself if that read fails. The old `notify("Could not load ...", true)` sites
  in Messaging, Contacts, Settings, Campaigns, Assets, the posts editor, Admin
  Users and CRM now use these helpers. Not yet converted: Promote Social's
  in-screen status lines, the Acquire and YouTube screens, and the React
  panels' own in-panel load errors (each already says so in its own screen).
- **A progress line** (`working`) has no timer: it stays until `end(id)` or a
  result with the same id.
- **Inside a window,** a message shows in that window; an error, progress line
  or success still there when it closes moves to the strip. A message with an
  id first takes its old copy back wherever it sits.
- **A Save** uses the small saved card, which takes the strip's place but never
  an error's.

Tests: `components/admin-messages.test.ts` drives the real script.
Not changed: the Builder's own notices (`UI_NORMALIZATION.md` question 10) and
messages on published pages.

## Tables (Alphire UX 8, SC-1179)

Sorting is a real `<button class="table-sort-btn">` inside the heading cell, and
the `<th>` carries `aria-sort` (8.7). Vanilla screens draw it with
`App.setSortHeader(cell, label, dir)` in `public/js/core.js`; the React Outreach
tables use `SortHeader` in `components/outreach-wizard/outreach-table.tsx`. A click
handler already bound to the cell keeps working, because the button's click
bubbles up to it. `App.compareSortValues` puts blanks last in both directions.
In `_tables.css` the heading cell has no hover colour (12.16) and the Actions
heading is left-aligned (12.15), both under `body.alphire-admin` so a published
page's tables are unchanged. The old convention check that forbade a button in a
`<th>` (`check_conventions.cjs` check 3) is retired.

## Dialogs (Alphire UX 9, SC-1180)

One shared "are you sure?" replaces the browser's own `confirm()` and
`prompt()` boxes on the CRM, Contacts, Contact Personas, Segments, Settings,
Promo Leads, Admin and Channels screens and on the React panels for the CRM
(pipeline, find, tasks, timeline), connections, invitations, inbound email,
Substack notes and YouTube outreach.

- It lives in `public/js/components.js`: `App.components.confirmDialog(opts)`
  and `App.components.promptDialog(opts)`, built on the shared Modal. React
  panels call them through `components/admin-dialog.ts`. Both answer later
  (a promise): `true` / the typed text only on the named button; Cancel, the
  corner ×, Escape and a second question while one is open all answer
  `false` / `null`, and nothing the question guards happens before the answer.
- The keyboard stays inside, Cancel takes focus first, and focus returns to
  the button that opened it. Delete is red, a choice blue, a save green,
  Cancel white.
- Every window the shared Modal draws takes `--bg-surface` and a 1px
  `--border-strong` border on admin screens (`src/css/_layout.css`, fenced to
  `body.alphire-admin` and kept off `.builder-public-site`).
- SC-1181 moved the rest: Messaging, the posts editor, Acquire, YouTube,
  Training, Assets, Video, Asset Categories, Polls, Promote Social and
  Campaigns. Every `alert(` there became a message in the strip. A video-link
  prompt keeps the text selection it was opened on.
  `App.components.excerpt(text, max)` shortens an item's text so a question can
  name it ("Delete the tweet "…"?").
- **Check P1** (`scripts/check_ui_doctrine.cjs`, in `npm run check:ui`) fails
  on `alert(`, `confirm(` or `prompt(` in any `public/js/*.js` or React panel.
  **Not covered**, because the Builder keeps its own questions (rule 11.1):
  `public/js/builder.js`, `public/js/richtext.js`, `components/builder/**`,
  `components/builder-*` and `components/admin-builder-editor.tsx`.
- Tests: `components/admin-dialog.test.ts`, `scripts/builder/uiDoctrinePopups.test.js`.

## Is the switch finished? Every rule, met or exception (SC-1182)

**Measured 2026-12-27** on this branch, with the fixture project (made-up data,
nobody's real records). A browser walked all 183 admin screens at **1440 and 1024
pixels wide** and recorded, per screen: sideways page scroll, filter bars that
wrap or are cut off, tab bars without `role`, sort headings without `aria-sort`,
icons thicker than stroke 1, button words not in Title Case, images without alt
text, clickable `div`s and inline `style=""`. Its numbers are quoted below.
Phones (10.10) are not decided by the rulebook and were not measured.

"Check" names what reads it: **`check:ui`** is `npm run check:ui`
(`scripts/check_ui_doctrine.cjs`, rule id in brackets); **`check:alphire-ux`**
fixes the base values; **`check:titles`** walks every screen's heading sizes;
**sweep** is the 2026-12-27 walk above, not a standing check.

| Rule | Status | Checked by, or the reason |
|---|---|---|
| 1.1 to 1.4 Title Case | **Exception** | The sweep reads screens, not dialogs. Buttons and tabs on the 183 screens are Title Case except Builder extension pages (Builder, 11.1), Engage Comment Responses "To write" and the product word "eBook". **The shared "are you sure?" dialogs are not:** about 90 `confirmLabel` calls (`public/js/` crm, segments, campaigns, promoteSocial, acquire, youtube, contacts, polls, channels, promoLeads, messaging, training, admin, assets, settings and others; `components/` settings, crm-timeline, crm-tasks, crm-pipeline, crm-find, connections, substack-notes, youtube-outreach) give a button and heading such as "Delete contact", "Remove card", "Run job". Not changed here: each wording is a screen of its own to look at; filed as a follow-up. `Remove Field` (CRM field config) was fixed in this pass. No standing check on admin text. |
| 2.1 No literal colour or size | Exception | `check:ui` [R3], [R8] stop new literals only. Old literals remain in `legacy.css` (the base file for published pages too), so they cannot be swept without touching client sites. |
| 2.2, 2.3, 0.x Base values | Met | `check:alphire-ux`: 91 values match the lock; none is readable by a published page. |
| 2.4 Readable text | Met | The values are the rulebook's (`check:alphire-ux`). Individual screens' own colours were not measured. |
| 2.5, 2.6 Font, own tokens | Met | `check:alphire-ux`. |
| 2.7 No light grey borders | **Exception, in part** (SC-1189): ordinary boxes, tables, plain buttons and the fields, dialogs and pop-ups named below are dark; the Builder editor's cards, tiles, drag handles and empty boxes (and some messaging, docs and campaign previews) still draw pale see-through outlines, about 129 admin-only classes at last count | `--border-strong` and `--border-line` (the old `--border-light`, renamed because a name that is dark in the admin and pale on a client's page needs its own) are `#475569` under `body.alphire-admin`; the lock records alphire-ux `645b647`. `--border-light` is gone. Published pages, About, Explore, the Builder's page drawing (`.builder-public-site`), the admin's previews of client pages (`.client-page-preview`) and the CRM form editor's preview (`.crm-form-preview-form`) keep today's pale `#cbd5e1` / `#e2e8f0`. `scripts/builder/alphireBorders.test.js` fails if the admin border drops under 4.5 to 1, if `--border-light` returns, or if a fenced place stops getting the pale value. Measured on the built admin shell (`app-shell.html`), pale neutral borders went from 319 to 0; coloured status borders (green save, red delete, tinted notices) are not grey and were left. Fields and dialogs drawn by script (the Acquire pattern handler editor, the Builder's Pages and module filter boxes, section title box, module editor dialog, media picker, pop-up editors, rich-text toolbar and text box) are fenced to the dark value in `_builder-react-overrides.css` and tested in `alphireBorders.test.js`. `legacy.css` still carries `--border` `#0f4f8f` and `--muted` (see "Settled later"). |
| 3.1, 3.2, 3.4, 3.5 Button kinds, shape, disabled | Met | `check:ui` [B1], [B2] (all admin files and panels; named exceptions listed in the script). |
| 3.3 Two heights, 3.8 icon buttons | Met | [B2], plus the rules at the end of the button system in `legacy.css`. |
| 3.6 Visible focus | Met by the stylesheet, not measured on each screen | `legacy.css` button focus ring. |
| 3.7 One main action | Met by eye on the screens seen; no check | Not measured by the sweep. |
| 3.9 Choice in a dialog | Met | [B2]; `admin-dialog.test.ts`. |
| 3.10 Row actions are icons | **Exception** | The one icon table `App.ACTION_ICONS` (`public/js/core.js`). Edit, Delete and Remove are icons with a name for screen readers on Admin's user list, Settings > Projects admin users, CRM field config and YouTube Outreach (seen in a browser with made-up rows). **Still words (Edit, Delete or Remove), not changed here:** Substack Notes (`substack-notes-panel.tsx`), Context manager, YouTube miner tables (`youtube.js`), Training (`training.js`), Settings > Redirects, Settings > Inbound Email, Settings > AI Providers, Substack Miner, Outreach Wizard learn controls, CRM Tasks, CRM Timeline and the CRM Pipeline board. Several of these are cards or lists rather than table rows, which this row does not claim to cover. Also YouTube Outreach keeps words for Pause, Resume, Write a Draft and History, which have no icon in the table. Converting the rest is a ticket of its own. |
| 3.11 Not-a-kind list | Met | Named in [B2]. |
| 4.1 to 4.3 Title row | Met | `check:ui` [H1]; `check:titles`. |
| 4.4 Three heading levels | Met | `check:titles` reads `h1` to `h6` only; it does NOT read `<label>`s, which is how Acquire > YouTube and Web drew a label at 32px under a 24px title (fixed here, now 18px, found by measuring labels by hand). `adminHeadingFence.test.js` keeps clients' content out. |
| 4.5 No spaced capitals or pill headings | Met | [H1]. |
| 4.6 Busy toolbar | Exception | See 8.10: two bars are not one row. |
| 5.1, 5.2 Tab bar and tab | Met by the stylesheet | `_tabs.css`. |
| 5.3 Tabs reachable | Met | Sweep: 0 `.tab-bar` without `role="tablist"` on 183 screens at both widths. |
| 6.1 A label on every box | Met | `check:ui` [F1] (pages, scripts, panels); `uiDoctrineBoxLabels.test.js`. |
| 6.2, 6.3, 6.4 Label place, alignment, box size | Exception | Only forms listed under "Forms" above are moved; the rest keep their widths. See "Left alone, with the reason". |
| 6.5, 6.7, 6.8, 6.9 Box style, radios, label wrap, control choice | Met by the stylesheet, not measured everywhere | `_forms.css`; no check. |
| 6.6 Nothing overlaps or is pushed out of view | Exception | Contacts Explore **fixed here** (`public/js/contacts.js`, `legacy.css`): each filter's picker and value box now sit under the label, 270 to 294px wide and inside their card at 1024 and 1440 (they were 23px). Still open: the YouTube miner filter checkboxes (Acquire, YouTube) spill out of a 67px column (215px of content). |
| 6.10 Label wrapping setting | Met | `data-label-wrap` on checked forms ("Forms" above). |
| 7.1 One strip | Met | `check:ui` [M1]; `admin-messages.test.ts`. |
| 7.2 After a Save | Met | `App.components.SavedNotice`; no check. |
| 7.3, 7.4 Error and empty-state wording | Exception | Wording is by eye; the leftovers are in "Open after the series". |
| 7.5 Ask when ambiguous | Met | [P1] and the dialogs of SC-1180/1181. |
| 7.6, 7.7, 7.8 Short words, once, no stale screens | Exception | By eye; the "DEPLOY TEST MARKER" banner on the Reddit tab of Acquire was found in this pass and deleted. |
| 8.1, 8.3 Table look, wrap | Met | `_tables.css`; `check:screens` (`npm run check:screens`, not run in CI). |
| 8.2 Filter row | Met | `_tables.css`. |
| 8.4 No sideways page scroll | Exception | Sweep at 1024: 3 of 183 scroll sideways. Contacts Explore **fixed here** (checked again at 1024 and 1440: none). Docs (`.docs-flow-drop`, a flow diagram 1064px wide) and the Builder extension probe page (a diagnostic) remain. At 1440: none. |
| 8.5 A name is never cut short | Met by eye, no check | |
| 8.6 Lists that grow have search, filters, sort | Met by eye | |
| 8.7 Sort is a button with `aria-sort` | Met | Sweep: 0 `.table-sort-btn` without `aria-sort` on 183 screens at both widths. |
| 8.8 New list takes the shape of its neighbour | Met by eye | |
| 8.9 No `style=""` | **Exception** | Sweep at 1440: **1167 inline styles on 52 screens** (not counting `display:none`). Source count: acquire.html 126, messaging.html 70, assets.html 55, contacts.html 43, observe.html 37, layout.html 25, campaigns.html 20 and smaller; `public/js`: builder.js 42, observe.js 25, acquire.js 22, assetsVideo.js 20, crm.js 14. Each is a one-off layout choice; moving one means opening that screen at four widths, so it is done screen by screen, not here. |
| 8.10 One-row filter bars | **Exception** | Sweep (overlap test, 1440 and 1024): 14 screens held a bar that was not one row; after checking each, 3 were real. **The Topics AI toolbar** (Messaging) is **fixed here**: one row at 1440 and 1024, the picker 224px, Search takes the rest. Still open, each needs more than a small fix: **two date boxes stacked in a table's filter cell** (Acquire > YouTube comments, `.youtube-date-filter-wrap`) and **the YouTube miner filter checkboxes** (cut off). The other eleven (Substack miner, Context, Visual Editor, Reddit comments, YouTube outreach, Substack Notes, DM list, Activity log toolbars, Video curation, and the YouTube and Substack runs filter) read as wrapped by position only: their items sit in one band. |
| 9.1, 9.2 Dialog width, no scrolling | Met | `check:ui` [D7]; this pass narrowed Settings > APIs > Select Facebook Page from 854px to 386px (the width of what it holds). |
| 9.3 Dialog background and border | Met | `_layout.css` (SC-1180). |
| 10.1 One icon family, stroke 1 | **Exception** | Drawn icons: the sweep found 0 thicker than 1 on 183 screens after this pass (it moved the row-action table in `core.js`, Observe, Assets video, Outreach and Fonts from 1.8 or 2 to 1). The sweep measures only drawn icons. **Emoji or typed characters used as icons remain:** Training folder and page emoji (`training.js`), pin emoji on the Assets clip buttons (`src/pages/assets.html`), a pencil and a cross in `acquire.js`, a cross in `campaigns.js` and in `associations-panel.tsx`. No standing check. |
| 10.2 `!important` | **Exception** | `legacy.css` 53, `_builder-react-overrides.css` 121 (Builder), `_builder-react.css` 65 (generated, Builder), `_tables.css` 3, `_crm.css` 3, `_forms.css` 1. Most hide a state (`display: none`) or beat a style a component writes inline; the rest need the rule that loses fixed and a look at the screen. |
| 10.3 40-character word | Met on the checked forms | The fixture holds one (YouTube, Reddit rows); no standing check. |
| 10.4 No breakpoint-only layout | Met | `check:ui` [R1]. |
| 10.5 Open and close | **Exception** | The Training folder opens and closes by swapping its emoji on something that is not a button (`training.js`). Other screens were looked at by eye only. |
| 10.6 Real buttons and links, alt text | Exception | Sweep: 0 images without `alt`; **13 clickable `div` or `span` on 2 screens** (Acquire 10, Assets > Create Video tool 3). |
| 10.7 Container styles must not reach user text | Met by eye | |
| 10.8 Focus, selection and hover | Met by the stylesheet | |
| 10.9 Tiles | Met by eye | |
| 10.10 Phones | Not decided by the rulebook | Nothing new added. |

### Where the limits of that sweep are

It reads screens as they open with the fixture's made-up data. It does not open
a dialog, a form that only appears with a record in it, or a React panel behind
a button. A "met by eye" row is a claim nothing but a person looking would
catch, and a row marked "Met" on a check is only as good as that check (the
checks read markup and code, `check:titles` reads real sizes). The old
`UI_NORMALIZATION.md` rows, which were measured on 2026-11-06, are closed with
a status each; this table is the measurement that replaced them.

### Open after the series (each is a ticket of its own)

- `style=""` on admin screens (8.9): 1167 on 52 screens, above.
- `!important` (10.2) and the Alphire `--border` and `--muted` values still
  overridden by `legacy.css`.
- Filter bars that are not one row (8.10): the two stacked date boxes and the
  YouTube miner filter checkboxes (the Messaging Topics AI toolbar is fixed).
- Docs flow diagram wider than the window at 1024 (8.4).
- 13 clickable `div`s (10.6).
- CSS rules no screen uses: NOT finished, and this says why. A class is often built inside a JavaScript string (`'ui-' + kind`), and clients' published pages load the same stylesheet, so "named nowhere in the repository" does not prove "used by no screen", and a deletion no one opened a screen after is not safe. Deleted here: `.deploy-test-banner` (a yellow test marker, its one use removed from Acquire > Reddit). A safe sweep needs a browser pass over every screen with each candidate rule removed; that is a ticket of its own.
- Admin's user list when the real login loads rows, and forms that only open with data in them: not opened with real rows here.

### Rules that stayed in StarCaster

The Builder and its module panels (11.1), clients' published sites (11.2) and
StarCaster's own header (11.3) keep `docs/UI_RULES.md` (L6, L6a, L8, L8a, D1 to
D6, D8, D9, W0, W5, W7 four-sided spacing, W8, W9, A0 to A7, C7, C8, T6, R9's
dark blue, S1, S2, S3, S5, S6, P1 to P3, and the T7 width ladder kept for
reference) and `docs/MODULE_UI_DOCTRINE.md` sections 1a and 1b.


### Checks widened here (SC-1182)

- The whole-repo [M1] run now reads files directly inside `components/` (it skipped 85 of them).
- [F1] now reads a script tag split by a call that holds its own string (`esc(x || '')`), and a React box inside a `<label>` with no words.
- Admin's user list was opened at 1440 and 1024 with two made-up users answered by the test page (the test login is refused, so real rows never load there): the rows draw with Edit and Delete icons.
- [F1] skips a string passed to a call only when it holds no tag, so a box written inside `wrap('<input …>')` is still read.
- A failed CRM pipeline move is cleared whenever any other CRM tab is opened.
