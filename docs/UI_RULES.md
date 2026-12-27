# The Master UI Rules

**What this is.** Every rule the operator has stated about StarCaster's UI —
settings panels, admin forms, tables, and module output — distilled from his
recorded statements (`docs/OPERATOR_UI_FEEDBACK.md`, recovered 2026-08-09)
plus the examples he supplied when commissioning this list. This is the
master list for the module UI overhaul: **it grows as we proceed; it never
silently shrinks.**

**How to read a rule.** Each rule has an ID (stable — cite it in PRs), the
rule itself, and two annotations:

- *(source)* — the operator statement it came from, by date. "8/9 example"
  means the sample list he wrote when commissioning this document.
- **Status** — how it is enforced today:
  `[auto]`/`[type]`/`[test]` = a machine blocks violations (the check named
  in `docs/MODULE_UI_DOCTRINE.md`); `[eye]` = a human must look, and a PR
  that touched it must say so; `[TODO-check]` = nothing enforces it yet —
  candidate for the next checker.

Umbrella principles head each section in plain language; the numbered rules
are what they mean in practice. When a new statement arrives, it lands here
as a rule first, then gets a checker where one is possible.

---

## L — Labels

*Umbrella: labels are neat, short, aligned, and always fully visible.*

- **L1.** Form labels and fields are **left aligned** by default.
  *(8/9 example)* — **[TODO-check]**
- **L2.** Labels **never wrap**. *(8/9 example; doctrine E5)* — **[eye]**
  (CSS sets `white-space: nowrap`; the writing rule below is what keeps
  that from cropping)
- **L3.** Labels carry **no redundant or unnecessary words** — "Border",
  not "Border thickness in pixels". If a label needs a sentence, the
  control is wrong. *(8/9 example; doctrine E5)* — **[eye]**
- **L4.** **Never crop a word** — not in a label, a value, an option, or a
  column heading. Widen the container instead. *(8/9 example; 6/28 "the
  labels … are all cut off by the fields")* — **[TODO-check]**
  **Clarified 8/10 (no carve-out — the rule stands in full):** "never crop
  a word" means never cut *through* a word. It has never forbidden dropping
  whole words. So a truncating cell (T7 rung 10) must **break between
  words** and never mid-word: *"Delray Beach Tennis…"*, never *"Delray
  Beach Tennis Cen…"*. In the operator's words, *"we want the extra code to
  gracefully crop cell contents between words."*
  **"The extra code" is literal — CSS cannot do this** (verified
  2026-08-10): `text-overflow: ellipsis` cuts at whatever character lands on
  the edge, and `-webkit-line-clamp` wraps at word boundaries but then
  shortens the last line to make room for its own ellipsis, landing mid-word
  too ("Junior Tenni…"). The compliant technique is to drop whole words in
  JS until the text fits — see `clampCellTextToBoundary()` in
  `public/js/builder.js`, which also handles hyphen-separated slugs and
  re-runs on resize. Labels, options and headings still get widened or
  reworded rather than shortened at all.
- **L5.** Labels never **overlap** their controls or neighbors. *(6/28
  "Ensure that none of the labels overlap with the forms")* — **[eye]**
- **L6.** Item-grid columns get **header titles** — and this **applies to
  card-style item managers too** (ruled 8/9): a manager that repeats field
  labels on every card converts to a titled-column grid, with fields that
  genuinely can't be columns (image pickers, long text) in a spanning
  secondary row. Pattern: `.builder-item-grid` (successor to the nav
  grid). *(7/1 "Give each of those field columns titles: Parent Page,
  Page Name, Slug, Width, Action"; ruling 8/9)* — **[eye]**
- **L6a. A titled-column grid is not the only shape an item manager may
  take — and it is the wrong one once the columns stop lining up.**
  *(8/12, on the Feature Cards manager: "I always want labels to be in a
  column of the same length so the fields line up on the left. The same
  applies to the field column and buttons. They should all line up neatly
  in columns and rows. (This really isn't in doctrine anywhere?)")* It is
  — it is W0 — but **W0 exempts item managers**, and that exemption is
  what let this one look sloppy beside the lattice next to it.

  So a card manager may instead be **one labelled block per item**, on its
  own lattice: `.builder-card-editor` in Feature Cards is the pattern.
  Every label sits in a track of one fixed width, every field in a track
  of one width, and a control too wide for half a row spans to the end and
  starts at the same x as the rest.

  **Two label/field pairs may share a row here** — W0's "one control per
  row" is relaxed for this shape, because the operator asked for it by
  name: *"Add the Alt tag to the three other fields at the top of each
  feature card to form a 2x2 field setup with labels for each field."*
  Both label tracks take the same width and both field tracks the same
  width, so the pairs line up as columns rather than staggering.

  **Buttons get a track, not their natural width.** "Choose Icon" and
  "Choose Image" are different lengths; sized to their content they line
  up on their right edges and stagger on their left. A fixed button track
  (`--card-editor-button`) lines up both edges — the operator named
  buttons in the same breath as labels and fields.

  **Which shape to reach for:** a manager whose fields all fit as columns
  stays a titled-column grid (L6) — the breadcrumb manager still is. One
  with fields that cannot (pickers, long text, more than about four
  columns) takes the labelled block, because that is the one where the
  spanning secondary row was already breaking the column alignment.

  **A FOURTH markup shape wears `data-lattice-pairs`: a STACKED pair —
  label above its control, both on one left edge** (panel sweep 14/15,
  ticket 86bbjt1be, 2026-09-14). The Blog Card Template designer, which
  renders *inside* the Card Manager's settings panel, is built from
  `.bcm-control`: a bare `<span class="bcm-label">` over a select or a
  number box. It matched none of the three pair selectors `check_panels`
  reads, so **the entire content of that panel was absent from a 684-panel
  green run** — and what the run was green over was a wrapping flex bar
  whose seven Structure controls sat at seven different left edges across
  three lines. That is the operator's opening sentence of this whole sweep
  ("the column width varies arbitrarily"), still live in the one panel
  nothing had ever measured. Carousel's lesson for the third time.

  It is READ, not converted. The obvious retrofit is `label.field`, which
  is the same stacked shape — but W0 says that one is being *retired*
  rather than styled, because it breaks the moment a control grows a third
  child, and half these controls already hold a number box and a unit.

  **What the stacked shape changes about the room rule, and why that is a
  correction rather than a weakening.** `room = labelW - labelTextW`
  measures the horizontal gap between a label and its field: its floor
  (30px) says a beside-pair must not be cramped, and its ceiling (140px, on
  declared managers only) says a label track must not be a `1fr` notch
  pushing every control sideways. **A stacked pair has no horizontal gap at
  all** — its label box IS the column, which the field fills too — so on it
  that subtraction measures the unused tail of a word and nothing else. At
  1920 the designer's honest, correct two-track grid reported a 187px
  "notch" that does not exist. Both bounds are therefore skipped where the
  geometry says stacked (control below its label, same left edge, read from
  the render and never from a class). Nothing else is relaxed: the four
  comparative assertions and the cropped-word check still run, and those are
  the ones that caught the real defect — reverting the grid to the old flex
  bar fails with 21 problems naming the exact stagger, and cropping a label
  still fails as L4. Both were watched to fail.

  **A THIRD markup shape wears `data-lattice-columns`: one flat grid**
  (panel sweep 10/15, ticket 86bbjt1b6, 2026-09-13). `.builder-item-grid`
  — the breadcrumb trail manager — puts its header titles and every row's
  cells in a single grid as direct children. It is neither the Navigation
  list's header-band-plus-rows nor the Table editor's real `<table>`, so it
  matched no selector `check_panels` had and could not opt in at all; and
  `check_panels` separately excludes `.builder-item-grid` from the ordinary
  lattice measurement, so **the largest control in the breadcrumb panel had
  never been measured by any sweep.** Declaring it took the run from 4
  titled-column managers to 5. Carousel's lesson word for word: a manager
  that opts into neither attribute is not passing, it is absent.

  (The run's own summary line says 15, not 5. That line multiplies its
  headline counts by the three widths it measures at — `columnGridsSeen`
  and `panelsSeen` are both incremented inside the width loop — so
  "684 panel(s) and 15 titled-column manager(s)" means 228 panels and 5
  managers. Quote the real count here, never the summary line's.)

  **What a green run on a flat grid is evidence of, and is not.** Measured
  in the browser, this shape's header spans and row cells sit at *exactly*
  the same offsets and widths (0/121, 129/121, 258/86) — one grid, one set
  of tracks, every child stretched to the track it lands in. So the four
  comparative assertions (row widths, per-column offsets, per-column
  widths, title containment) are satisfied before any CSS is written and
  **cannot fail here**, and the run says so on every pass rather than
  counting them as checked. What it does assert on this shape, and what
  both break-tested red: the resolved `grid-template-columns` track count
  against the declared one, and every **declared** row — the cells sharing
  a `data-lattice-row` — rendering the declared number of cells. That is
  the same discipline the single-pair count uses, for the same reason — a
  count must not read as a verdict.

  **The second of those reads a stamp, not the geometry, and that is the
  whole point** (review round 2, 2026-09-13). It first shipped chunking the
  cell list with a fixed stride (`i += declared`), which made every chunk
  hold `declared` cells by arithmetic: the assertion could only fire when
  the TOTAL was not a multiple of `declared`, so the one thing it was
  documented as catching — a row rendering a different number of children
  from the header — was the one thing it could not see. Grouping by grid
  row instead does not fix it, and that was **measured** rather than
  reasoned about: auto-placed cells fill `declared` tracks per row whatever
  the markup did, so on a panel deliberately broken into a 2-cell item and
  a 4-cell item, grouping by resolved grid row, by wrap in x and by y all
  returned 3/3/3/3 while the panel was visibly scrambled. (`gridRowStart`
  computes to `auto` here in any case — Chromium does not resolve
  auto-placement into computed style.) A missing cell does not SHORTEN a
  row; it shifts every later cell up one slot.

  So a flat grid must stamp **every** cell with the row it belongs to —
  `data-lattice-row={index}`, and `"header"` on the title band — because
  the trail items render as Fragments and an item has no element of its
  own to count cells in. A flat grid whose cells carry no stamp is
  reported as unreadable and fails saying so; it is not measured around.

  **And a declared manager with no layout box is a CANNOT TELL, not a
  failure.** `grid-template-columns` resolves to used pixel values only for
  an element that generates a box; inside a `display: none` ancestor it
  computes back to the specified value, which the track parser counts as 5
  against a declared 3 and reports as a drift that has not happened. **On
  the flat shape** the check confirms the manager has a box before counting,
  and records a blind spot (exit 2) when it does not — whether the manager is
  hidden by an ancestor or on itself. That cover does **not** extend to the
  nav and table shapes: a boxless manager of either reads every rect as 0,
  passes all four comparative assertions trivially, and is reported as
  measured. Confirmed by hiding the Navigation manager — exit 0, still
  counted. Said here rather than left to be rediscovered, because a green run
  over a nav or table manager nobody could see is worth nothing. Not
  reachable through today's declarers —
  a collapsed module card unmounts its editor rather than hiding it — so
  this is a guard against a future hidden surface, said out loud so a green
  run over it is never counted as evidence.

  **A per-field width can be invisible to `check_panels` by construction**,
  and the breadcrumb Separator was, for as long as it existed. The check
  measures a field's SLOT — the grid cell — and that slot was always the
  column's full 213px and always correct; the `style={{ width: 48 }}` was
  on the `<input>` inside it, so the control stopped 165px short of the
  block edge while every field around it reached it. No browser run could
  have caught it and none did. The guard is a unit test on the rendered
  markup (`builder-breadcrumb-module-settings.test.tsx`), which is where
  "never a width on an individual field" is actually enforceable.

  **Carousel is the second adopter, converted in the panel sweep
  (2026-08-26, task 86bbjt1az).** It is the test case for the sentence
  above rather than a new decision: an image picker, a description
  textarea, and four fields riding a `.builder-item-grid-sub` row whose
  auto-fit tracks were computed independently of the three columns over
  them, so nothing below an item's first row lined up with anything above
  it. It reuses `.builder-cards-panel-fields` — the same grid, the same
  CSS, `data-lattice-pairs="2"` — rather than a second pattern.

  Its sub-row was also built from `label.field`, the shape W0 says to
  **retire rather than style**, so the manager carried two label geometries
  at once: one label beside its field in the columns, another stacked above
  a full-width box underneath. Converting the shape retired both problems
  in one move, which is the usual sign the shape was the bug.

  **And it had never been measured.** `check_panels` selects item managers
  on `[data-lattice-pairs]` and `[data-lattice-columns]`; this one declared
  neither, so every sweep since the check was written found nothing to look
  at here and reported OK. Declaring it took the run from 558 measured panel
  groups to 564. A manager that opts into neither attribute is not passing —
  it is absent, and the two are indistinguishable from the summary line.

  **Reminders is the third adopter, and it needed one thing the other two did
  not: a way for a BOXED card to join the list's grid** (2026-09-13, panel
  sweep 11/15, ticket 86bbjt1b9). A feature card and a carousel slide are rows
  of one grid with no box of their own, so the list can simply BE the grid. A
  reminder record is a collapsible bordered panel with its own header, and a
  box cannot be `display: contents`. Built as a grid per card, the two records
  in the fixture came out with right-hand label tracks of 130px and 115px
  eight pixels apart — a speech-bubble record carries "Border Color" and a
  strip record carries "Placement", so `max-content` measured each card
  separately and they disagreed. That is the exact failure L6a's "the whole
  list is one grid" sentence exists to prevent, arriving through the one shape
  that sentence does not cover.

  `subgrid` is the answer and it is already the house mechanism — it is how
  `feature-cards` and `program-list` share the editor's `lattice-start` tracks.
  The list declares the five tracks; the card, the settings block, the criteria
  panel, the criteria list and each criterion box all carry
  `grid-template-columns: subgrid`, so one chain of boxes reads one set of
  tracks. It works here and not on the schema panels for the reason
  `components/builder/builder-module-chrome-slot.tsx` records: the chain is
  direct children the whole way down, with no wrapping flex container in the
  middle. A nested box's own padding is absorbed out of the first and last
  track, which is what indents the criteria block — a real box, not a number
  somebody chose.

  **And the declaration goes on the LIST, never on the card.** `check_panels`
  measures each `[data-lattice-pairs]` element as one group, and a group always
  agrees with itself: declared per card, the two records could drift apart by
  any amount and both would report clean. Declared on the list, every field in
  every card is bucketed by its label's x, and a card that stops lining up with
  its neighbour shows up as a third and fourth bucket against a declaration of
  two. Verified by breaking it — dropping the shared tracks fails with
  "declares 2 pair-column(s) but its labels start at 3 different x-positions",
  and removing the declaration does not fail at all: the run stays green and
  the measured count drops from 693 groups to 690. Absent and passing, one more
  time.

  **A manager that REPEATS needs a third thing: a name** (2026-09-13, review
  round 2 of the same ticket). "On the list, never on the card" has no element
  to land on when the manager is rendered once per item: the criteria block
  lives inside every reminder record card, so the blocks are siblings under
  different cards and their only common ancestor is the list, which already
  declares a different pair count. Left as one declaration per block, it is the
  group-of-one blind spot again one level down — criteria in card 1 and card 2
  could drift apart by any amount and both report clean, and the tracks in this
  very panel have already been measured 124px and 118px apart once.

  So a repeated block NAMES the lattice it shares —
  `data-lattice-group="reminder-criteria"` beside its `data-lattice-pairs` —
  and `check_panels` measures every box wearing one name as a single group
  against the PANEL. That is the same "boxes plus an origin" shape the
  chrome/settings seam already uses (86bbq065f), for the same reason: two
  groups that each agree with themselves is one blind spot, not two checks.
  Verified by breaking it — indenting the SECOND card's criteria labels by 37px
  fails six times at 1440/1600/1920 as `item manager reminder-criteria — 2
  box(es): labels are 2 different widths (155/118px)`, and **the same break with
  the name removed reports OK across 693 panels.** That pair is the evidence;
  one half of it on its own would only have shown that something fails.

  **The gutter is the TRACK, not the track plus a gap** (same round). The base
  sheet gives the record list `gap: 12px`, and `gap` is the shorthand — it sets
  `column-gap` as well. So the space between the two columns rendered as 52px
  (the declared 40px `--builder-field-room` track PLUS the inherited 12px)
  against an acceptance criterion asking for a real 40px, and because every
  subgrid below sets `column-gap: 0` the cards absorbed the list's gutters
  unevenly: two control tracks the CSS resolves as equal — 181.438px and
  181.453px — rendered **193px and 174px**, nineteen pixels apart. That is the
  sweep's own founding complaint arriving one level up, and `check_panels`
  cannot see it: it buckets fields by pair-column and compares only within a
  bucket, so a left-vs-right asymmetry is invisible to it by construction.
  `column-gap: 0; row-gap: 12px` on the override — what
  `.builder-cards-panel-fields` has carried from the start — measures at 1440
  as a gutter of exactly **40px** with tracks 198.938 / 198.953. The two
  rendered control widths come to **198.94 and 185.95** even then, because a
  nested box's padding is absorbed out of the first and last track; closing
  19px to 13px is the honest claim, and the 40px the rule asks for is exact.
  The automated guard is a source assertion in
  `builder-reminder-module-settings.test.tsx`, not a browser check, because no
  browser check here can fail on it.

  **Take the shorthand off EVERY box in the chain, not just the top one**
  (2026-09-14, round 3 of the same ticket). The paragraph above was done one
  level too high: the three boxes that round newly made subgrids — the criteria
  panel, the criteria list and the criterion card — kept `gap`'s column half
  from the base sheet at 10px / 12px / 10px. A subgrid whose own `column-gap`
  is wider than its parent's takes the extra out of its own tracks, so each box
  shrank the one inside it, and the sheet's written claim that a criterion
  control "takes the ordinary field track, the same one every other control in
  the module takes" was false: measured at 1440, the module's field track began
  at x=250.25 and every criterion control began at x=255.25. With all three
  zeroed both begin at **x=245.25**, and the whole lattice gains 2.5px per
  control track — which is where 196.438 above became 198.938. The record
  list's gutter is unmoved at exactly **40.00px**, checked at 1440, 1600 and
  1920. The criterion control still ends **15px** short of the module's
  (429.19 against 444.19) and that residue does not come off: it is the
  criterion card's `padding: 12px 14px` plus its 1px border, absorbed out of
  the last track — the same 15px of real box that makes the nested indent.

  **A guard that quotes the declaration it guards is a guard that reads its own
  documentation** (same round, and the reason for the send-back). The source
  assertion above matched `/column-gap:\s*0/` against a rule body that still
  contained its own explanatory comment — and that comment says `column-gap: 0`
  twice, while explaining why the declaration is there. Deleting the
  declaration left the test green. A comment is the one thing in a stylesheet
  guaranteed to restate the declaration beside it, so a rule body is stripped
  of comments before any assertion sees it. Two further rules fell out of
  fixing it: break each line **separately** (round 2 deleted both at once and
  read the failure of the half that worked as proof of the half that did not),
  and give each declaration its own named test so the failure says which line
  went. A selector that names two rules is the same hazard one step over — the
  criteria list shared its `grid-column` rule with the header, so "the body of
  the rule with this selector" found the placement rule and reported a missing
  declaration that sat four lines below. One selector, one rule.

  **A collapsed card is an unmeasured card**, and that was the older half of
  this. The record cards start collapsed (`isRecordCollapsed` returns true
  until clicked) and `check_panels.openPanels` did not click them, so from the
  day the check was written the entire Reminders editor was measured as ONE
  field — the module's Label — while it rendered seven label widths and five
  field positions underneath. Panel sweep 2/15 seeded two real records here and
  said in the fixture itself that seeding did not make them measurable. Opening
  them is a fourth expand step in `openPanels`, scoped to the card class rather
  than to every `Expand *` button on the page.

  **The other three panels of sweep 11/15 needed no change, and that is a
  measurement rather than a glance** (2026-09-13, ticket 86bbjt1b9). Current
  Poll, Messaging Topic List and Messaging Tag List are schema-driven, so the
  generator already lays each axis column out on W0's mechanism; every one of
  their axis columns sits BESIDE its neighbours, and a side-by-side column is
  its own lattice by rule. Measured at 1440: Current Poll's three columns start
  at x=93/578/1107, Tag List's four at x=93/529/834/1144, each flush left with
  its own fields ending on one line, and the last column's right edge landing on
  the panel's own (1347px) — L8's one rectangle. The shared chrome joins the
  first column's tracks in both (Tag List's chrome controls start at x=218 and
  its Content controls at x=218), which is ticket 86bbq065f's slot doing its
  job. All four panels were then broken on purpose and watched to fail by name
  before the pass was believed; what was broken is recorded in the ticket's PR.

  **Two things this sweep measured and deliberately did NOT fix, because both
  are wider than the four panels it is allowed to touch:**

  *   **A `width: "full"` field is invisible to `check_panels`.** Messaging
      Topic List declares three (`URL Param`, `'All' Label`, `Post Feed URL`);
      the check measured its Content group as **6 fields** while the panel
      rendered **9**. A `full` field makes its strip a full-width block, and a
      full-width block matches none of the check's group selectors, so the
      field is neither held to the lattice nor reported as skipped — absent and
      passing, one more time. Narrowing the three to `text-md` makes all nine
      measurable, which is how this was found; it is not the fix, because it
      also took the Content column from 699px to 985px and started the panel
      wrapping at 1600 as well as 1440. The real fix is to teach the check the
      full-width-block shape, which touches every panel that uses `full`.

  *   **A wrapped axis column lands under a column with a different field
      track.** `.is-lattice .builder-schema-panel-columns` is a wrapping flex
      row (deliberately — content-sized columns with the slack in the gaps), so
      on a narrow panel a column drops to a second row. Measured at 1440:
      **22 panels** wrap, Messaging Topic List among them, whose Frame column
      lands directly under Content with its controls at x=175 against Content's
      x=232. Two label tracks, 57px apart, one under the other — which is the
      operator's own 2026-08-13 sentence, arriving through the one route the
      chrome-seam fix (86bbq065f) does not cover. It is not fixable inside one
      panel: which column lands under which depends on the width, and holding
      wrapped columns to a shared lattice is a generator change across all 22.
      **Fixed 2026-09-20 (ticket 86bbzzv49) — see the rule below.**

  **L8a — a column that wraps under another shares its field edge**
  (2026-09-20, ticket 86bbzzv49). When an axis column drops to a second line
  and lands under another, the two start their fields at the same x. Columns
  side by side on one line are still separate lattices (W0, per column); only
  a column STACKED under another — the line above, the same left edge — is
  held to it. Subgrid cannot do this, because a flex line break is not a grid
  row and which column lands where depends on the width, so it is measured:
  `lib/builder-client/builder-stacked-columns.ts` clears, measures the natural
  layout, and stamps `--lattice-stack-label` on the column with the narrower
  label track, which the lattice rule turns into a floor
  (`minmax(floor, max-content)` — it can only widen). It never breaks a line to
  line a column up: if a floor would wrap one more column, the upper column
  gives its floor back, and if even that reflows, nothing is floored.
  `check_panels` measures it (`measureStacks`): every stacked pair's first
  control-track row must start at the same x, and a run that finds no stacked
  pair at 1440 is a 2, not a pass. Before the fix it reported 23 stacked pairs
  off by 5–101px across 1440/1600/1920 — Messaging Topic List's Frame 57px
  left of Content, exactly as the ticket measured; after it, none.
  **How it is built, and how it is checked (rewritten 8/13).** The first
  cut got the shape right and the mechanism wrong — a fixed `11ch` label
  track, `1fr` fields, an `11rem` button — which is the per-field width W0
  forbids, and it lined up by coincidence. It is W0's own mechanism now:
  the LIST is one grid, every field `display: contents`, tracks measuring
  the longest label and longest control across **every card at once**, plus
  `--builder-field-room`. That is also what makes card 2 line up with card
  1 rather than each card being its own grid.

  The two field tracks are an equal share of the leftover rather than
  `max-content`: this manager is one half of a fixed 50/50 editor, and the
  content-measured version came to 794px inside a 695px column and cropped
  the buttons off the edge. Between the two pair-columns is a real 40px gap
  track, and the wide rows run to the block's right edge with their buttons
  pushed onto it — **L8**, added 8/13 after the shape was still wrong with
  every row individually correct.

  **The manager declares `data-lattice-pairs="2"`, and that is what makes
  it checkable.** `check_panels` measures any element carrying that
  attribute as a lattice group, holds each pair-column to W0 separately,
  and fails a group whose labels start at more x-positions than it
  declared. It also measures the LABEL of a `--full` field inside such a
  group — the control still spans, but "Description" and "Icon Image" are
  the longest labels here, and skipping the whole pair is what let a
  cramped 10px label track pass as green. `seed_fixture.mjs` seeds two real
  cards, because an empty manager measures nothing and passes.
  — **[browser-check]** `npm run check:panels`

  **The declaration is not only for item managers — any block the check
  cannot otherwise see wears it.** The trigger block
  (`.builder-module-trigger-settings`: "Trigger", and "Button Label" on
  Confetti) sits above the axis columns on Speech Bubble, Confetti and the two
  Proximity Effect panels. `check_panels` reads axis columns, the chrome's own
  strip, and groups carrying `data-lattice-pairs` — and that block is none of
  the three, so for as long as it had existed its rows were skipped in
  silence. Underneath, its rows were `BuilderSettingRow fullWidth`, whose base
  rule sizes tracks PROPORTIONALLY (`minmax(0,1fr) minmax(0,2fr)`) against the
  whole panel rather than against their own content: at 1440 the word
  "Trigger" held a 414px label track while the control, correctly capped at
  `--builder-field-long-max`, ended 268px short of the block's right edge.
  A notch (L8) on four panels, passing green because nothing measured it.
  Fixed 2026-08-29 by giving the block the same two `max-content` tracks every
  lattice group uses, so the pair sizes itself to its own content instead of
  taking a proportional share — **bounding the block rather than widening the
  control**, which is what W9 and L8 ask for when they disagree — and by
  declaring `data-lattice-pairs="1"` so it can never go unmeasured again.
  Two things the fix had to get right, both found by looking at the panel
  rather than at the check: the block's BOX stays full width (sizing it to
  `max-content` too squeezed the game-trigger note from one line into a
  five-line column, L7), and the pairs are pinned to the first two tracks
  (a trailing filler track makes the note spannable, but auto-placement then
  scattered Confetti's two rows across three columns).
  *Panel sweep 8/15, ticket 86bbjt1b4.*

  **What a green run on a declared block is, and is not, evidence of
  (decided 2026-09-05, ticket 86bbufmdt).** The paragraph above ends "so it
  can never go unmeasured again", and that turned out to be half true. On
  2026-09-03, while merging the sweep, the Definition of done's break-test
  step was performed on this very block and **both deliberate breaks came
  back green** — including reverting the `grid-template-columns` line the
  sweep had just shipped, which is the 268px notch itself. The question the
  ticket asked was whether `data-lattice-pairs` should carry an assertion
  that can fail, or whether it is coverage-only and its green must be
  labelled as such.

  **The answer is the first, and both halves are now in place.** The cause
  was not that a within-track defect is unmeasurable — the harness had
  already computed the number and thrown it away:

  - **The room rule had a floor and no ceiling.** `room = labelW -
    labelTextW` was failed only when it fell under 30px, the cramped look
    W0 was written against. Under the reverted grid this block measured a
    label track of 418px carrying a 56px word — **362px of spare room**,
    which IS the notch, expressed as a number the check already had.
    `assertManagerRoom` (`scripts/ui/lattice-room.mjs`) now bounds it at
    **140px**, and that number is measured on both sides rather than
    proposed: every one of the 30 declared-manager groups on a correct
    build sits at exactly 40px with zero variance, the loosest group
    anywhere in the app is 133px (the `breadcrumb` Content column, whose
    label track is a shared fixed token and so is legitimately wider than
    its shortest label), and the defect is 362px.
  - **Three of the four trigger blocks render ONE row**, and the four other
    lattice assertions are all `new Set(...).length > 1` comparisons, so on
    those blocks they cannot fail whatever the CSS does. `check_panels`
    already knew this trap — it is why a shared lattice needs
    `shared.length > 1` before it is measured at all — but the declared-
    manager list carried no such guard. The ceiling is a property of one
    field set rather than a comparison, so it bites at n=1; and the harness
    now **prints how many declared pair-columns rendered a single pair**, on
    green runs as well as red — including when the number is zero — so the
    count in the closing line can never again be read as a verdict over
    assertions that had nothing to compare.

  **Every one of those questions is asked per PAIR-COLUMN, and getting that
  wrong is how the first attempt at this fix failed review.** W0 is a
  per-column rule: a manager declaring `data-lattice-pairs="2"` puts two
  label/field pairs on a row, and each column is held to the rule on its own.
  The ceiling shipped in round 1 took `Math.min` over the whole group and ran
  outside the loop the floor check runs inside, so on a two-column manager a
  correct left column pinned the minimum at 40px and a notched right column
  was **invisible** — and 5 of the 10 declared managers in the fixture are
  two-column (`feature-cards`, `carousel` Slides and Cards, `program-list`,
  `blog-tag-cloud`). The assertion added to close a hole could not fail on
  half the blocks it covered, which is the same shape as the defect. The
  single-pair count had the mirror of it: measured per group, a two-column
  manager holding one item counted as comparable while every comparative
  assertion in both its columns was vacuous.
  `bucketFields` (`scripts/ui/lattice-room.mjs`) is now the **one** definition
  of a pair-column, shared with `assertLattice`, so the ceiling and the floor
  cannot ask different questions about the same geometry. Two definitions of
  "column" is exactly how one assertion ends up policing a different shape
  than the one beside it.

  **The scope is the declaration, deliberately.** A block carrying
  `data-lattice-pairs` is a self-contained lattice sizing its label track
  from its own content, so room beyond the token is a defect. An axis
  column's track is a token shared across every panel in the app, so a
  short label in it legitimately has room to spare; policing those would
  fail some 600 correct groups for obeying the rule.

  **One of the two original breaks is still not caught, and that is a
  finding rather than a gap.** `padding-left: 40px` on
  `.builder-setting-label` passes, scoped to this block or applied to every
  lattice panel in the app. It takes the room from 40px to 80px — more than
  the rule asks for, under the ceiling — and inside a block whose labels all
  carry the same padding it moves every label equally, which is not a
  stagger. `labelTextX` exists to catch exactly that indent and does so in a
  **mixed** group (the 2026-08-11 heading incident); in a homogeneous one
  there is nothing for it to disagree with. Tightening the ceiling under
  80px to catch it would be picking a number from one break rather than
  from the measurements, and would leave no room for a manager that later
  adopts a shared label token as legitimately as the breadcrumb column does.
  — **[browser-check]** `npm run check:panels`, and
  `npm run test:builder` for the assertion itself, which is pure and so is
  the one part of this gate CI can run.

  **The OTHER shape is a titled-column grid, and it declares
  `data-lattice-columns="<n>"`.** L6a offers two shapes and the paragraphs
  above only describe one of them. A genuinely tabular manager — the
  Navigation Links list, where a real menu runs to a dozen links — stays a
  titled-column grid rather than becoming a labelled block per item, because
  four labelled rows per link would make the manager longer than the whole
  Style block above it. That shape has no per-row labels at all, so it
  matched none of `check_panels`' pair selectors and was skipped in silence.
  It opts in with `data-lattice-columns`, n counting every titled column
  including the actions column, and the check then holds it to: it rendered
  rows at all; every row puts n cells on its line; each column has one
  offset and one width down the whole list; and each title sits over the
  column it titles.

  **Two markup shapes wear this declaration.** The Links list is a div grid —
  a header band, a rows container and rows, all reading one set of CSS tracks.
  The Table module's editor is a real `<table>`, and `check_panels` was taught
  that shape on 8/24 (thead/tbody/tr, colspan for a spanning cell). Before
  that, a `<table>` could not opt in at all: declaring on one failed with
  "rendered no rows", so the only choices were to leave a spreadsheet
  unmeasured or to rewrite it as a div grid to satisfy the checker.

  A real table is the easier half of the problem, because it shares its tracks
  BY CONSTRUCTION rather than by two containers agreeing on a width. The
  failure below is one a `<table>` cannot have — which is worth knowing when
  choosing a shape, not only when checking one.

  **What the declaration cost to learn.** The Links list had spent months
  with its header band and its rows as two separate flex containers, each
  working the columns out from a different available width — the band's own
  8px side padding, and an "Action" title narrower than the three icon
  buttons under it. The columns disagreed and the error grew across the
  row: at 1440 "Page Name" sat 15px right of the field it titled and "Slug"
  21px. Two containers cannot share a track width by computing it twice;
  they share it by reading it from one place. Both now read
  `--nav-link-cols`.

  **Named exemption — an indented child row overhangs L8's right edge.**
  In the Links list a nested link indents one step per level, and the indent
  is *paid back on the right*, so the row slides sideways as a whole instead
  of shrinking and its action icons deliberately sit beyond the top-level
  ones (operator, 2026-08-14). That is a real exception to L8's single right
  edge, granted deliberately and recorded here so it is not mistaken for an
  oversight. It is also why the rows stay separate boxes rather than
  becoming `display: contents` children of one grid: only a box can slide.
  `check_panels` measures each column's offset RELATIVE TO ITS ROW so an
  indented row is not failed for obeying this, and checks the row's own
  width instead — a child row that ever started *shrinking* rather than
  sliding is the regression that would catch.

  **`.builder-slider-item-grid` is EXCLUDED from measurement by name**, and
  that is the third way a manager can be absent rather than passing (panel
  sweep 12/15, ticket 86bbjt1bc, 2026-09-13). The first two are "declares
  neither attribute" (Carousel) and "is a shape the check has no selector for"
  (the breadcrumb flat grid). This one is worse, because the fields ARE a shape
  the check reads — `label.field`, one of its three pair shapes — and it walks
  past them anyway: `check_panels` filters every pair through
  `.closest('.builder-slider-item-grid, .builder-item-grid')` and drops it. The
  exclusion is correct in itself (an item manager runs its own lattice, so it
  must not be measured against the axis column containing it), but it was
  written before any of these managers declared themselves, so the effect was
  a clean pass over a manager nobody had looked at.
  Three blog panels — Related Posts, the TOC and Author Bio — were built from
  it and reported OK on every sweep since the check existed. Measured at 1440
  before the conversion: each panel's own fields at label-width 125 /
  control-x 125, and every field in its manager at 0. The TOC carried a third
  x of its own, 16px, from an inline `marginLeft` indenting each H3 card.
  **Three manager shapes are still unmeasured, not one.** An earlier version of
  this line said "one panel still wears the shape — `blog-category-filter`",
  and that inventory being wrong is the whole mechanism: a later sweep reads
  this paragraph to find out what is left, and anything missing from it is
  left behind (review round 2, 2026-09-13). Counted from the sources rather
  than remembered, a manager is unmeasured when it carries one of the two
  EXCLUDED classes and declares neither opt-in attribute:

  <!-- LATTICE-INVENTORY-TABLE — `builder-lattice-inventory.test.tsx` finds the
       table by this marker and fails if the marker is missing. Anchoring on a
       sentence meant that rewording it (and the next sweep WILL reword it, since
       converting one makes it three) silently matched nothing, and the test then
       blamed the table for omitting every file instead of saying the anchor had
       moved. Review round 3, 2026-09-14. Keep this comment directly above the
       table. -->

  | Panel | File | Shape |
  |---|---|---|
  | `social-share` (platform list) | `builder-module-card.tsx` | `.builder-slider-item-grid` |
  | `program-list` Sessions | `builder-program-list-module-settings.tsx` | `.builder-item-grid--sessions` |
  | `program-list` Prices | `builder-program-list-module-settings.tsx` | `.builder-item-grid--prices` |

  `blog-category-filter` was a fourth until panel sweep 13/15 (ticket
  86bbjt1bd) converted it. These three belong to no ticket yet. `builder-lattice-inventory.test.tsx` pins this table against the
  sources, so converting one of them, or adding a fourth, fails a test until
  this list is updated — the doc cannot silently drift out of date again.
  (Program List's own item cards ARE measured: they declare
  `data-lattice-pairs="2"`. It is the two nested session/price grids inside
  them that are not.)

  **A THIRD variant of the labelled block: `--stacked`, one pair per row.**
  The 2x2 shape assumes the manager has a wide block to sit in, which is true
  of Feature Cards, Carousel and Program List — each is one half of a 50/50
  editor. A manager that lives inside an AXIS COLUMN does not have it, and W0
  makes that permanent rather than transient: an axis column stays compact and
  the leftover width goes to the gaps, so the column does **not** grow with the
  screen. Measured at BOTH 1440 and 1920, the five tracks split a 429px column
  into 94px text fields in Related Posts, 144px in Author Bio and **52px** in
  the TOC — where the field holds `junior-high-performance-academy` and a
  select reading "H3 (sub)". That is the operator's own words about this family
  of panels: *"You always either shorten fields to the minimum length or just
  assign a random width."*
  So a manager inside an axis column declares `data-lattice-pairs="1"` and adds
  `.builder-cards-panel-fields--stacked`, which is the same grid with two
  tracks instead of five — the shape the existing `max-width: 1200px` media
  query already switches to. L6a permits both by name; two pairs sharing a row
  is a relaxation the operator asked for on a wide block, never a requirement.

  **What a green run on a declared pair-column is evidence of, and is not.**
  The four comparative assertions compare fields WITHIN a pair-column, so a
  change that moves a whole pair-column together cannot fail them. Measured
  2026-09-13: a CSS rule setting `width: 40px` on every `--b` control in the
  Related Posts manager took that column's controls from 94px to 40px and its
  rows' right edge from 429 to 375 — a visible notch beside the `--wide` rows
  still reaching 429 — and `check_panels` exited **0**. The same rule narrowed
  to a single field failed at all three widths, naming the panel and the
  manager. So this check catches a field that disagrees with its neighbours,
  which is W0; it does not catch a block that disagrees with its own outline,
  which is L8 and still **[eye]** exactly as L8 says.

  <!-- CHECKER-BLIND-SPOTS -->
  **What the panel checker cannot see — a `full` field outside a declared
  manager.** Recorded here because this ticket's own rule says an undocumented
  exemption is indistinguishable from an oversight (review round 3,
  2026-09-14). `check_panels` drops a `full`-width field from its field list
  ENTIRELY unless the group around it declares `data-lattice-pairs`
  (`scripts/ui/check_panels.mjs`, the `full && !group.hasAttribute(...)` line).
  The drop happens before any comparison runs, so such a field is not merely
  excluded from the width comparison — it is never measured at all.

  The consequence is a composite control: an image picker is one slot holding
  an entry box plus a **Choose Image** button. The slot can reach the block's
  right edge correctly while the entry box inside it is squeezed to a third of
  its neighbours, and no browser gate reports it. Sweep 12/15 added an
  entry-box assertion that catches exactly this, but only inside a DECLARED
  manager — which is where its own defect was.

  Measured at 1440 on 2026-09-14 across the app's 14 composite picker fields:
  four are in undeclared ordinary columns and unmeasured, and three of those
  are visibly squeezed —

  | Panel | Field | Slot | Entry box | Ordinary sibling |
  |---|---|---|---|---|
  | `blog-post-card` | Featured Image | 373 | **207** | 373 |
  | `blog-author-bio` | Photo | 373 | **207** | 373 |
  | `blog-newsletter-subscribe` | Image URL | 373 | **207** | 373 |

  29 characters of a 45-character path, beside siblings showing the whole
  thing. **Measured identically on `main`, so this is pre-existing and belongs
  to no ticket yet** — it was found while reviewing sweep 12/15 and is written
  down rather than fixed there, because two of these panels would have been
  fixed outside that ticket's scope and the third is outside it entirely. The
  cheap fix is to extend the entry-box assertion to ordinary columns; the cost
  is that it fails three panels on day one, which is a decision for whoever
  takes it, not a thing to slip into a layout sweep.

  `builder-lattice-inventory.test.tsx` pins this section to the code, so the
  day the drop stops happening the doc is forced to stop claiming it does.

  **A fourth instance, and this one is NOT pre-existing — Blog Post's Meta tab.**
  Measured at 1440 on 2026-09-14, `blog-post` → **Meta** → *Image*: entry box
  **207px** inside a 373px slot, beside Slug / Author / Publish Date / Excerpt
  at 373px each. On `main` the same box is **395px** — the widest control on
  that tab. Bringing the tab onto one lattice (this sweep) did what the ticket
  asked, every slot now ending on 595, and in doing so took 188px off the one
  control whose room a button competes for. It sits on the **Meta** tab rather
  than the Content tab the panel opens on, which is why three review rounds and
  the reviewer's own 14-picker sweep walked past it: the panel renders one tab
  at a time, so a browser sweep sees Content and nothing else.

  **The obvious fix was tried, measured, and rejected.** Stacking the button
  under the input — the rule that fixed the identical defect inside the
  `--stacked` item managers — gives the picker its whole track, and costs more
  than it buys: the picker's one-row `max-content` was the only thing holding
  that column at 373, so stacking collapses the **whole tab** to 218px and the
  Slug (`junior-high-performance-academy`, 282px of text) starts truncating.
  That trades one squeezed field for five narrower ones and a truncated name —
  the operator's own complaint about this family of panels, arrived at from the
  other direction. The real question is what width a lattice column should take
  when its content is a file path and an `<input>`'s intrinsic width (~216px)
  does not know what it holds; that is a W0/W9 decision, not a layout tidy-up,
  and it is left open here deliberately rather than settled inside a sweep.

  **Named exemption — the Post List panel's Card Manager note.** Its Frame axis
  holds one `num` field, so W0 keeps that column about 180px wide and the
  note ("Card content, layout, and style are set in the Card Manager module")
  wraps to six lines. Widening the column to fit a sentence is the opposite of
  W0's "columns stay compact, the gaps take the slack", and moving the note to
  another axis is a D8 decision about where the setting belongs, not a layout
  fix. Left as it is, deliberately, and recorded here rather than left to be
  rediscovered (panel sweep 12/15).

- **L7.** Unclear wording is a bug: if the operator has to ask what a
  label or help text means, reword it. *(7/24 "come up with a clearer
  description. I'm not quite sure what that even means")* — **[eye]**
- **L8. THE BLOCK EDGE — a form is one rectangle, not a stack of rows.**
  *(8/13: "how the overall form lines up on the right and left, which gives
  the appearance of a coherent whole. Not sure how to describe that kind of
  aesthetic sense for doctrine, but please try.")*

  Here is the try. W0 lines fields up **going down** — one label width, one
  field width, per column. L8 is the other axis: the form has an outer
  boundary, and every row is responsible for it.

  1. **One left edge and one right edge.** The leftmost thing in every row
     starts at the same x and the rightmost thing ends at the same x. A
     control that stops short leaves a notch; one that runs past leaves a
     bump. Either reads as a row that does not belong to the others.
  2. **A wide control runs to the edge, not to wherever it ran out.** A
     description, an image URL, a picker — they span the remaining columns
     and finish flush with the fields above them.
  3. **A trailing button belongs to the edge**, pushed to the end of its
     row, and the same width as any button under it. Two buttons of
     different text lengths, each sized to its own words, line up on the
     right and stagger on the left; give them a floor width
     (`--builder-picker-button-w`) so they read as a column.
  4. **The space between columns is a real gap** — the same 40px
     (`--builder-field-room`) W0 puts between a label and its field. Left
     column's field running straight into the right column's label is what
     makes two columns read as one run-on row.
  5. **Chrome sits on the same edges.** The card's title starts at the left
     edge; its up/down/delete buttons end at the right one.

  *Why it is worth a rule:* every part of this can be individually
  "correct" — each row aligned, every field sized by the lattice — while
  the block still looks unresolved, because the eye reads the OUTLINE
  before it reads the rows. The rule that produced the complaint was
  followed. The shape was not.

  *Why it kept needing a person to spot it:* `check:panels` measures rows
  against each other, and a notch or a bump is a property of the whole
  block. Until something measures the outline, this one is **[eye]** — the
  operator's, usually, which is exactly the cost it is meant to remove.

  **A related blind spot, closed 2026-08-16.** "Rows against each other" was
  also why a whole column shifted one grid cell to the left could pass: every
  label still lined up with every other label, and every control with every
  other control — the column agreed with itself perfectly while rendering
  each swatch in the label track and each label in the control track. Social
  did exactly that when its second settings column's heading took one cell
  instead of spanning the tracks. `check_panels` now also asserts that each
  control renders to the RIGHT of its own label, which fails a slipped pair
  without needing anything to measure the outline.

  **The seam between the chrome and the columns, measured since 2026-09-07.**
  The blind spot above had a twin, one level up: `check_panels` scored the
  chrome strip as one lattice group and each settings column as another, and
  **two groups that each agree internally both pass while disagreeing with
  each other**. Measured on 2026-09-07, 35 of the 37 panels carrying both put
  their controls on two different vertical lines — from -25px on `image` to
  +78px on `breadcrumb` — while the check reported a clean pass over all 224
  panels, as it had for weeks. That is the defect the operator pointed at on
  2026-08-13: *"notice in the left column how the column width varies
  arbitrarily between the Settings fields and the Layout fields."*

  `check_panels` compares the two directly now, and the panels known to be
  staggered were recorded in `scripts/ui/panel-seam-baseline.json`. **That
  record may only ever shrink:** a staggered panel not in it fails as a new
  regression, and a panel in it that lines up fails as a stale entry. Every
  run prints how many are recorded and which ticket owns them, so a bounded
  check never reads as a clean sweep.

  **Closed 2026-09-08 (ticket `86bbq065f`) — the file is empty and the
  assertion is not.** The fix is one mechanism applied once: the shared chrome
  is rendered INTO the panel's first settings column and flattened with
  `display: contents`, so its labels and controls are grid items of that
  column and `max-content` measures the chrome and the column at the same
  time. Reasoning, and why it is a slot rather than a CSS rule, is in
  `components/builder/builder-module-chrome-slot.tsx`; the short version is
  that two grids cannot share a track, `subgrid` needs an unbroken grid chain,
  and `.builder-schema-panel-columns` is a wrapping FLEX container in between —
  deliberately, because wrapping outranks the column count (L4/W5) and ten of
  these panels already wrap at 1440. `feature-cards` and `program-list` reach
  the same place with subgrid instead, because their single column is a direct
  grid item of the editor.

  **A shared lattice takes the LARGER of the two tracks, and that is visible.**
  On a panel whose first column is wide, the chrome's own controls move out to
  the column's control track — on `blog-search` from 207px to that column's
  846px track, with the controls themselves still bounded by
  `--builder-field-long-max`. That is what "one rectangle" costs and it is the
  intended outcome, not a side effect: an edge is shared by one side moving.

  **An entry added to that file from now on is a REGRESSION being recorded,
  never an exemption.** The assertion did not retire with the list — a merged
  panel is measured by comparing the chrome's own rows against the column's
  other rows, so losing the flattening, or adding a settings panel that never
  renders a `BuilderModuleChromeSlot`, fails on that panel's name.

  Two things about the geometry, both measured and both counter-intuitive:
  the chrome is **below** the settings columns on 30 of the 35, not above
  them (a module with its own settings editor renders the editor first and
  the shared chrome after it), and a column sitting **beside** the chrome —
  `carousel`'s Image Border — is a separate lattice by design and is not
  compared at all. The check names each panel it skips and why, rather than
  dropping it in silence.

  **Named exemption — the heading and floating-image chromes are flowing
  bars, not lattice columns.** `.builder-heading-module-chrome` and
  `.builder-floating-image-module-chrome` are one flowing line of
  module-level settings (D1/D2). They have no tracks to line anything up
  with, so the 40px of trailing room and the stretched control that W0 gives
  a lattice label buy nothing there and cost correctness: when Heading joined
  the lattice on 2026-08-11 the Background select stretched to 100% of the
  bar and the word "Alignment" printed on top of it (L5). They are excluded
  by name from the shared label rule in `src/css/_builder-react-overrides.css`
  (`.builder-react-root .is-lattice :is(...):not(.builder-heading-module-chrome *,
  .builder-floating-image-module-chrome *)`).

  **These two are the only chrome exemptions, and the shared
  `.builder-module-chrome` is deliberately NOT one of them** — it is measured
  as a lattice group on purpose, and since 2026-09-08 it is a member of the
  first settings column's lattice rather than a group beside it. Recorded here
  because Panel sweep 7/15 asked for it: until 2026-09-07 both exemptions
  lived only in a CSS comment, and an undocumented exemption is
  indistinguishable from an oversight.

  Neither is reached by the seam assertion at all, which is why neither needs
  recording in the baseline: they carry no `.builder-module-chrome` strip.
  `carousel` is the third panel the assertion does not judge, and for a
  different reason — its settings column sits BESIDE the chrome rather than
  stacked with it, so there is no shared edge to hold it to. The check names
  that skip on every run rather than dropping it in silence.

- **L9.** **A short setting keeps its label BESIDE the control; a text box
  takes its label ABOVE** — UI normalization screen 7 (task 86bcyrqbp).
  A **colour, toggle (checkbox or switch), number or dropdown** is one row:
  label on the left, control on the right. A **text box or text area** puts
  its label on the line above, because the box wants the full width and a
  long label beside it squeezes both. Before this, CRM put a label line over
  even a single dropdown, Training right-aligned labels that wrapped onto
  three to five lines, and Themes' underline toggles carried a second
  caption that wrapped beside the box.

  - **No label wraps onto more than two lines at 1440 wide.** If it would,
    shorten it (L3) or move the explanation into a `.meta` hint.
  - **Never a second caption that repeats the row's label** next to a
    checkbox ("Link underline ☑ Underline links"). The row label is the
    label; give the input an `aria-label` if it has no `<label for>`.
  - **Plain admin markup:** add `.form-grid-beside` to a
    `.standard-form-grid` — labels left-aligned (L1) in a column as wide as
    the longest label (capped at 16rem), dropdowns and numbers sized to
    their content rather than stretched across the screen. A text box with
    its label above uses `.form-field-above`. Both live in `_forms.css`.
  - **CRM form editor:** `.crm-form-editor-setting-beside` puts a dropdown
    or slider on one row with an 8.5rem label track, matching the colour
    rows (`.crm-form-editor-setting-color`) that already worked this way.
  - **Never crop to get it on one row — L4 outranks this rule.** A dropdown
    whose choices are phrases ("Show the success message") in a column too
    narrow to show them whole beside a label keeps its label above, as the
    CRM form editor's "When a visitor submits" does — and so does Settings ›
    Projects' "Active Project", whose choices are project names of any
    length in a 360px card.
  - **Builder (React):** `BuilderSettingRow` is already label-beside; a
    checkbox goes in it bare, as Themes' "Cards overlap photo" does.

  *(review ticket 86bcyp009, operator 2026-11-05: "I like all of them")* —
  **[eye]**

- **L10.** **Title Case for every word that names a thing you click or a
  part of the screen** — buttons, links drawn as buttons, an icon button's
  tooltip, headings, toggles, tabs, table column headings and **form field
  labels**. Sentences (help text, notes, error messages, the text inside an
  empty box) stay in sentence case, and so do names. Capitalise the first
  word and every other word except the small ones (a, an, the; and, but, or,
  nor, for, so, yet; as, at, by, in, of, on, to, up, via, per, vs, with,
  from, into, onto), unless the small word is part of the verb ("Set Up",
  "Sign In"). This is the one capital-letters rule for both projects: the
  full rule, with its examples, is Spirality's
  [`docs/UI_DOCTRINE.md`](https://github.com/mentor24-maker/spirality/blob/main/docs/UI_DOCTRINE.md)
  §1, and a change to it is made in both. *(SP-138, 2026-11-05; field labels
  added by the operator 2026-11-15, SC-811; bringing StarCaster's labels into
  line is SC-812)* — **[auto]** for form field labels:
  `scripts/builder/labelCase.test.js` (rule in `lib/labelCase.js`) reads every
  `label="…"` prop, each string a `label={…}` expression can result in
  (`label={a ? 'One' : \`Last ${n} Days\`}`), `<label>` text — including a
  `<span>` caption when the label has no text of its own, but not a hint span
  (`meta`, `muted`, `hint`, …) — and Builder settings fields declared as data
  (`{ key, label, control }`, in the React panels and in `public/js/`'s
  frozen Builder alike; a dropdown option's `{ value, label }` is not a field
  label) in `components/`, `lib/builder-client/`, `src/pages/`,
  `src/layout.html` and `public/js/`, and fails `npm run verify` on one that
  is not Title Case. A label written as a full sentence, ending in a full
  stop, stays a sentence — **except a checkbox's caption**, which is a label
  and is refused if it ends in a full stop: never add punctuation to get a
  label past the check; shorten it to a Title Case caption and put the
  explanation in help text. Units ("px", "ms") stay lower case. Comments
  (`//`, `/* */`, `<!-- -->`) are not read, and nor is the `label` prop of a
  component that uses it for something else (`DriveLink`, `RunResult`,
  `LessonRow` in `NOT_FIELD_LABEL`). Buttons, headings and tabs are still
  **[eye]**.
  **What it cannot see** (check these by eye): a label held in a variable or
  passed through a differently named prop (`boxLabel`, a component's default
  parameter), a label built in plain JS by concatenation, a caption shown
  only under a condition (`{show ? <span>Primary Color</span> : null}`), a checkbox drawn
  by a component (`<Toggle label=…>`) rather than an `<input type="checkbox">`
  inside a `<label>` (its caption is checked, but a full stop still passes),
  a word joined to a fill-in or holding code (`${n}th`, `{name}'s`,
  `$price`) — that one word is skipped, though the words around it are
  read — and
  text that quotes a label elsewhere (an error message saying "Most
  Actions per Day must be…"), which has to be changed by hand when the label
  changes. The link names in `lib/pageInboundLinks.js` are the exception: a
  test reads each module's panel and fails when one stops matching.

## D — Density and layout of panels

*Umbrella: compact forms — no wasted screen, no scrolling that a better
layout would avoid.*

- **D1.** **Minimize vertical space.** Related controls share a row; a
  control never takes a row of its own when it could join its neighbors.
  *(6/30 "The goal is to minimize vertical space and the need for
  scrolling"; 6/30 "Put all the card elements on the same line")* —
  **[TODO-check]**
- **D2.** **No wasted right side.** A panel whose rows are short arranges
  its groups side by side (columns), not stacked down the left edge.
  *(8/9 "look at all the wasted screen real estate on the right side";
  7/24 "since there is plenty of room to the right … display the selected
  pages to the right, parallel to the Pages section")* — **[TODO-check]**
- **D3.** **No orphaned fields.** A lone small control stranded on its own
  row is a layout bug. *(8/9 "Orphaned fields")* — **[eye]**
- **D4.** A form row may hold **1–3 equal-width columns** of grouped
  fields. *(6/30 "let's let each row be from 1-3 equal width columns";
  6/28 blog-post-list three-column design)* — **[TODO-check]**
- **D5.** Long forms are organized into **titled groups** in a fixed
  order: content → layout → style → advanced. *(6/28 "three sections
  (general, Page Design, Card Design)"; doctrine E3)* — **[eye]**
- **D6.** Rarely-touched settings collapse into **Advanced**; they never
  crowd the everyday controls. *(doctrine E3)* — **[eye]**
- **D7.** Windows and modals size to their content — wide when the content
  is wide *(7/2 "Let that window expand to 80% the width of the screen";
  8/11 "these editors can take up 75% of the screen … ensure none are
  unnecessarily constraining the content")* — and form modals **never scroll
  internally**, especially sideways *(doctrine §2)*. Concretely: a floor it
  never opens below, content sizing above that, and a 75% ceiling — never a
  bare px width. Enforced by `checkDialogWidths`. — **[auto]**

- **D8.** Panel controls are organized into **logical axes** — up to four
  titled columns, each holding the controls that belong to one aspect of
  the module. Use the canonical titles so a control lives in the same
  place in every module:

  | Axis | Holds |
  |---|---|
  | **Content** | what the module shows — text, items, images, links |
  | **Structure** | how it is arranged — layout mode, levels, columns, counts, sizing |
  | **Text** | typography — font, size, weight, transform, text colour, text shadow |
  | **Placement** | alignment, padding, margin, offsets |
  | **Frame** | border width / radius / colour, box shadow |

  "Shadow" is split on purpose — see A7. A shadow cast by the letters is a
  Text control; a shadow cast by a box is a Frame control. The unqualified
  word in this table used to read as "all shadows are Frame", which is how
  the Heading module ended up with a `text-shadow` filed under Frame.

  **An axis with nothing on it is not an axis.** Drop the column rather
  than render a titled empty space to keep a grid aligned.

  One, two or three axes is fine; **four is the ceiling**. A module that
  genuinely needs a fifth is a design question for the operator — the
  generator throws rather than render a cramped fifth column, so it
  cannot pass silently. *(operator 8/10, giving Navigation's own axes:
  "Structure / Text / Orientation / Border")* — **[type]** (the throw)
  + **[eye]** (which control belongs on which axis)

  *Open question he raised in the same breath, not yet decided:* border
  settings arguably belong to **Themes**, not to each module — a client
  can never be restyled globally while every module carries its own
  border colour. If that lands, the **Frame** axis empties on most
  modules and they drop to three. Tracked as its own piece of work; the
  axes are designed to collapse cleanly when it does.

- **D9. ORDER WITHIN AN AXIS: BLAST RADIUS, DESCENDING.** Fields on an
  axis are ordered by how much of the module they change — the setting
  with the widest effect first, the finest adjustment last.
  *(operator 8/13: "Do apply logic to the ordering of the fields, placing
  the most important/global first and most trivial last.")* — **[eye]**

  | | Rung | Examples |
  |---|---|---|
  | 1 | **Destination / source** — what the module points at or draws from | `targetPageUrl`, `crmFormId`, `filterParam`, `successRedirect` |
  | 2 | **Mode / layout** — the arrangement choice | `layout`, `cardLayout`, `style`, `navDirection` |
  | 3 | **What appears** — show/hide toggles and the copy each one gates | `showExcerpt`, `title`, `allLabel` |
  | 4 | **Size and spacing** | `fontSize`, `gap`, `size`, counts |
  | 5 | **Colour** | `color`, `activeColor`, `bgColor` |
  | 6 | **Fine adjustment** — the last 2% | `borderRadius`, offsets, `zIndex`, `transition` |

  Change the destination and the module does something else entirely;
  change the radius and it looks 2% different. That is the whole ordering
  principle, and it is why rung 1 leads even when the destination is a
  dull-looking URL field.

  **The toggle-pairing rule outranks this within a pair:** a toggle that
  gates one specific sibling field stays adjacent to it, toggle first, at
  whichever rung the pair belongs to. Splitting `showTitle` from `title`
  to satisfy a sort order would be worse than the sort is good.

  D9 is what replaced Advanced (A0): a rarely-touched control is now
  de-emphasised by sitting last on its axis rather than by being hidden.

## W — Field and control widths

*Umbrella: a control is as wide as its content needs — never as wide as the
screen allows. Within one panel, though, "as wide as it needs" is settled
ONCE for the whole panel (W0), not re-decided field by field.*

**Width is never bought from the content.** Narrowing a column until its text
clips is not a width decision, it is a decision to hide the data — see **T-1**.
A rendered module has the same obligation as a panel: on a real tenant page a
320px cap with `text-overflow: ellipsis` turned every tag name into a stub.

- **W0. THE LATTICE RULE — one label width, one field width, per column,
  each sized to the longest string in that column plus 40px.**
  Inside an axis column every label occupies **the same width** and every
  field occupies **the same width**, so labels start at the same x and
  fields start at the same x. One control per row: two label/field pairs
  never share a line.

  **How the width is chosen (refined 8/13).** Not a hardcoded number —
  the column measures its own longest label and its own longest control
  and adds 40px of room: *"Fields width is 40px more than the longest
  string … For the fields, I'd like to make it similarly flexible."*
  **Per column, not per panel** (operator's choice, 8/13): a short column
  like Structure stays tight instead of inheriting the width of the
  panel's longest label.

  **The columns themselves are compact; the GAPS take the slack.**
  *(8/13: "when the full width available is wider than the sum of the form
  columns, the difference should be spread equally between the spaces
  between the sections … the forms should stay comfortably compact, with
  just the 40px padding between columns.")* Each axis column is as wide as
  its own lattice needs, and all remaining width is split equally between
  the columns — first flush left, last flush right. This replaced
  `repeat(axis-count, 1fr)`, which handed every column an equal share
  whether it needed it or not; that is where the trailing space after
  short rows came from.
  *(operator 8/12, on the Table panel: "The form Labels column must be the
  same width so that the form fields all start in the same place. Even when
  you set up columns, you randomly stagger the placement of the fields so
  it looks very sloppy. Also, make all the fields the same length so they
  look neat and tidy. You always either shorten fields to the minimum
  length or just assign a random width. Every label should take up the
  same width, and every field should take up the same width.")* —
  **[browser-check]** `npm run check:panels`
  (`scripts/ui/check_panels.mjs` — measures the running app at 1440/1600 and
  fails on differing label widths, differing field start positions, differing
  field widths, or a label wider than its track. Verified to FAIL when the old
  `max-content` tracks are put back: 7 label widths, 7 start positions, 6 field
  widths. Not in CI — CI has no browsers — so run it before shipping panel
  work, like `check:screens`.)

  **This outranks W1/W2/W3 wherever they disagree, and they do disagree.**
  W3's per-type width tokens are what produced the stagger: each field was
  sized to its own content, so a 2-digit number select and a "Full width"
  dropdown ended up different lengths on adjacent rows, and each field's
  label track was sized to *its own* label, so the fields started at
  different x-positions down a single column. Tidiness across the panel
  beats tightness on any one row.

  **What W1 still means.** W1 forbids stretching a field to the *widest
  available* width — a field that fills the panel. It has never asked for
  minimum-width fields. A single moderate shared width satisfies both: not
  the width of the screen, not the width of the content, one width for the
  panel.

  **Controls that cannot stretch** — checkbox, colour swatch, alignment
  icon group — keep their natural size and sit at the **start** of the
  field slot. The slot is still the standard width, so the next column
  still lines up.

  **The mechanism is the point: the COLUMN is the grid, not the field.**
  Every strip and field inside it is `display: contents`, so the labels and
  controls become direct children of one grid and two `max-content` tracks
  measure the whole column at once. When each field was its own grid,
  `max-content` measured one row at a time — which is exactly how a single
  panel ended up with 7 label widths and 7 field positions.
  The one number left is `--builder-field-room` (40px) in
  `src/css/_variables.css`. **Never set a width on an individual field.**

  *Rolled out to **every module panel** and to the **row (section)
  editor**, 8/13 — the gate is deleted and nothing replaced it. A
  per-module opt-out would be the per-field width override in a bigger
  coat, which is what W0 exists to stop; a panel that fights the lattice
  gets fixed instead.*

  **There are THREE label/control shapes, and W0 covers all of them.**
  `.builder-module-field` (schema panels), `.builder-setting-row` (row
  editor and legacy module rows), and `label.field` — a `<label>` wrapping
  a `<span>` and its control, which stacks the label ABOVE a full-width
  box. The third is what the table CELL editor was built from, so drilling
  into an image inside a table cell reached a modal the lattice had never
  touched while the columns below it were correct *(operator 8/12: "some
  areas where our reformatting hasn't reached")*. `check_panels` now reads
  all three — a control the check cannot see is a control the rule does not
  cover.

  **`label.field` is being retired, not styled.** CSS can flatten it into
  the lattice, but only while it holds exactly two children: an image
  picker renders its input and its Gallery button as siblings, and a third
  child lands in the NEXT row's label cell and puts the whole column out of
  phase. Convert these to `BuilderModuleField`, which wraps the control
  side in a box of its own, rather than adding CSS that works until a
  control grows a second element.

  **Item managers are out of scope, deliberately.** A repeating card
  editor (social links, TOC entries, tag rows) is a titled-column grid
  under L6, not a column of the lattice; its fields legitimately share a
  row. Both the CSS and the check exclude them BY NAME rather than by
  accident — they render empty in the fixture today, so a pass that relied
  on their absence would be luck, and would turn into a false failure the
  day someone seeded one.

  **Out of scope is not the same as unruled (8/12).** The exemption says
  the panel lattice does not govern an item manager; it does not say the
  manager may stagger. Feature Cards was the case that proved the
  difference — the operator read the exemption's output as sloppiness, and
  he was right. A manager that cannot be a clean titled-column grid runs
  its own lattice instead: L6a.

  **W0 is not module-specific.** It belongs to any settings surface, so
  `check_panels` selects on `.is-lattice` rather than on a container —
  the next surface is measured the day it opts in, without anyone
  remembering to widen the check.

  **The row editor came last and was the same story.** It was one flat
  grid of 15 pairs in three EQUAL columns, so a Layout select and a
  2-digit padding box got the same share of the panel whatever they held,
  and its labels were allowed to wrap (`white-space: normal`) against L2.
  It now uses the same `.builder-schema-panel-column` markup as a module
  panel — Structure / Placement / Frame / Visibility — which is what makes
  a row read like a module (S1). Two controls needed W0's stated
  exception wired up by CONTENT rather than by a width-token class, since
  legacy `BuilderSettingRow` pairs carry none: a checkbox and a radio pair
  were being stretched across the field track and ending up adrift at its
  far end.

  **The chrome bar is not a lattice column.** The flowing row of
  module-level settings above a panel (`.builder-heading-module-chrome`,
  `.builder-floating-image-module-chrome`) is one line by design (D1/D2) —
  it has no tracks to line up, so it is excluded from the label room and
  the control stretch. Leaving it in was not cosmetic: on 8/11 the
  Background select stretched to the full width of the bar and the word
  "Alignment" printed on top of it (L5). The SHARED `.builder-module-chrome`
  is **not** excluded — `check_panels` measures it as a lattice group.

  ~~**Known gap:** a panel with an Advanced section renders it as a second
  row of columns, which under per-column sizing measures itself
  independently, so an advanced control sits out of line with its axis.~~
  **Closed by A0 (8/13), which deleted the Advanced section rather than
  aligning it.** Heading is where the gap became visible — its Advanced
  "Text" column sat ~150px left of the basic "Text" column above it — and
  it is the reason A0 gives for deleting rather than fixing: "That made
  Advanced the single blocker to rolling the lattice out across 22 of the
  32 schema-driven panels." One row of columns per panel, so there is
  nothing left to line up.

- **W1.** **Never stretch a field to the widest possible width.** *(7/1
  "I've begged and pleaded with every AI model I've used again and again …
  not to always force every field to the widest possible width")* —
  **[type]** (every field declares a width token — doctrine E2)
- **W2.** Fields of the same kind in the same group get **uniform widths**.
  *(6/28 "making all the form fields in the 3x3 sections the same width";
  6/24 "Make the two columns the same width")* — **[TODO-check]**
- **W3.** ~~Width follows content type: number inputs sized to their digits,
  percent selects small, text inputs medium, URLs/paths long.~~
  **SUPERSEDED BY W0 inside settings panels (operator 8/12).** Sizing each
  control to its own content is exactly what made panels look staggered and
  sloppy. The width tokens survive as *names* on the markup — they still
  say what a field is — but inside a panel they no longer set the width.
  W3 still governs field widths **outside** settings panels (CRUD filter
  bars, page forms), where there is no lattice to hold. *(doctrine E2)*
- **W4.** Sliders and other stretchy controls get a **bounded width** —
  never a full row. *(consequence of W1; violation observed in tractor-nav
  2026-08-09: Inner Opacity and Transition sliders span the panel)* —
  **[TODO-check]**
- **W5.** Columns and fields **may expand to avoid wrapping or cropping**
  (L2/L4 outrank W2's uniformity). *(8/9 example "Allow columns to expand
  width to avoid wrapping")* — **[eye]**
  Scope: settings-panel fields and their label columns. It is **not** a
  licence to widen a table past the viewport — inside a CRUD, T0 outranks
  it and the T7 ladder says how to buy the width back.
- **W6.** A field must never push another field out of view. *(7/1 "Page
  Title, Slug, and Template fields are so wide that they knock the
  Background field off the end so it is invisible")* — **[eye]**
- **W7. Outside a settings panel, a box is sized by what goes in it —
  three sizes, picked by content.** *(UI normalization 6 of 10, task
  86bcyrqbh, 2026-11-05: Training › Rules/Guides stretched three
  percentage boxes holding "50", "40" and "10" across about 1,180px; Themes'
  Theme name was about 400px; Outreach's Keywords ran the full width.)*
  This is W3 made concrete, with names you can reuse:

  | Box holds | Class | Token (`src/css/_variables.css`) | Room for |
  |---|---|---|---|
  | a number or percentage | `field-w-number` | `--field-w-number` | 6 characters |
  | a name or title | `field-w-short` | `--field-w-short` | 24 characters |
  | a list, a sentence, a web address | `field-w-long` | `--field-w-long` | 48 characters |

  The classes live in `src/css/_forms.css` and add the box's own padding,
  border and number arrows on top of the token, so the token reads as "room
  for the text". Every size also caps at `max-width: 100%`, so nothing
  overflows a phone. A component with its own stylesheet that cannot take
  the class (Themes, Outreach) uses the token in its own rule —
  `width: calc(var(--field-w-short) + 2rem)` — rather than a new number.

  **Several short boxes share one row.** Wrap each label and its box in
  `.short-field` and the group in `.short-fields-row`: the label sits beside
  its box, the pairs run left to right and wrap onto the next line only when
  the screen is too narrow. A short box never gets a row of its own just
  because the form grid gave it one.

  Inside a settings panel, W0's lattice still decides widths; W7 does not
  apply there. — **[eye]**

## A — Overriding the theme

*Umbrella: the theme does the styling; a module only overrides it
deliberately, and says so.*

- **A0. ADVANCED IS RETIRED FROM MODULE PANELS (operator 8/13).**
  There is no collapsed Advanced section in a module settings panel.
  Every setting sits on the axis it belongs to. **A1, A3 and A5 are
  withdrawn** — they only described where the collapsed section went and
  what it had to say for itself. **A2 stands and does the real work.**

  *(operator 8/13: "I'm second guessing the Advanced section at the
  moment. There aren't that many settings that go into it, and some of
  them are judgement calls. It may be more trouble than it's worth.")*

  **What the count showed.** 22 panels had an Advanced section holding 67
  settings between them — a median of 2. Twelve panels hid one or two
  controls; eight hid exactly one. That is a collapse, an override badge
  and a second row of columns to conceal two fields.

  **The boundary could not be applied consistently, even deliberately.**
  A6 ruled on 8/11 that text colour is basic. On 8/13, Simple Text, Blog
  TOC and Breadcrumb all still had their text colour inside Advanced —
  contradicted in shipped code within a day of the rule being written.
  A rule nobody can apply is not a rule.

  **A2 is what actually protected the theme, not the hiding.** A control
  that is empty and reads "theme" until you change it already says the
  theme decides this, wherever it sits on screen. The collapse added
  concealment on top and bought nothing — and A3 (the "N overriding the
  theme" badge) existed only to compensate for the concealment.

  **It also cost.** The Advanced row rendered as a second row of columns,
  which under W0's per-column content sizing measured itself
  independently — so an advanced control could sit out of line with the
  axis it belonged to. That made Advanced the single blocker to rolling
  the lattice out across 22 of the 32 schema-driven panels. Deleting it
  was less work than fixing it.

  **If a panel now feels crowded**, that is a signal about the module —
  too many controls, or a missing axis — and a design question for the
  operator. It is not a reason to reintroduce a hiding place (the old A4,
  which survives as A0's own guard).

  **A mode toggle on a row is not a hiding place (8/15).** The matched
  spacing rows — `V Margin` in place of Top + Bottom, with a chain-link
  icon that splits it — are doctrine E4b, and they are the shape the
  operator asked for when he raised this: *"Since we previously abandoned
  the idea of an 'Advanced' section, I'm thinking inline icons that can
  toggle between the default 'assumed match' form and the optional
  'separate values' mode."* What A0 deleted was a **collapse**: a section
  that took a control off the screen and made you know it was there. A
  matched row is on the screen, showing the value it is applying, with the
  split one click away on the row itself. The test: after the click, is the
  control where you were already looking? Collapse fails it; this passes.

- ~~**A1.** A setting that overrides a theme value lives in Advanced.~~
  **WITHDRAWN 8/13 — see A0.** Theme-backed settings keep the
  `theme-color` control (A2); they simply live on their axis now.
- **A2.** A theme override is **empty by default and shows the theme's
  value**, with one click to give it back ("theme"). Never a hardcoded
  colour pre-filled into the field — that is an override nobody chose.
  Schema: `control: "theme-color"` with `themeDefault`. — **[type]**
- ~~**A3.** Collapsed must not mean invisible — the Advanced summary
  states how many settings are currently overriding the theme.~~
  **WITHDRAWN 8/13 — see A0.** Nothing is collapsed, so nothing can be
  invisible; the badge was machinery compensating for machinery.
- ~~**A5.** Offsets live under Placement → Advanced.~~ **WITHDRAWN
  8/13 — see A0.** Offsets are still nudges rather than everyday
  placement, so they go **last on the Placement axis** (D9) instead of
  behind a collapse. *(operator 8/10)*
- **A4.** **If a control belongs to an axis, it goes on the axis.**
  Written as a guard against A1 becoming a junk drawer; it outlived A1
  and is now simply how panels are built. — **[eye]**
- **A6.** **Text colour is basic. Effects are advanced.** A1 is amended:
  being theme-backed is not by itself enough to collapse a control out of
  sight. The colour of a piece of text is the most ordinary thing anyone
  changes about it, so it sits on the **Text** axis with size and weight.
  What goes to Advanced is the *effect* layer — drop shadow, hover
  treatments, outlines-as-decoration and their like. Colour keeps its
  `theme-color` control (A2): empty still means "follow the theme", so
  promoting it does not pre-fill an override nobody chose.
  *(operator 8/11: "Don't put text color under Advanced. That is basic.
  Hover effects, dropshadows, etc. are advance.")* — **[eye]**
  **Superseded in part by A0 (8/13):** nothing is collapsed now, so the
  "effects go to Advanced" half no longer has anywhere to send them.
  Effects instead sort to the END of their axis under D9 — still
  de-emphasised, still one glance away rather than one click.
- **A7.** **A shadow belongs to the axis it actually shadows.** A
  `text-shadow` is a Text control; a `box-shadow` on a frame or card is a
  Frame control. Do not file a drop shadow under Frame because "shadows
  live on Frame" — read the renderer first.
  *(operator 8/11: "dropshadows should OBVIOUSLY go under text, not
  Frame. Not sure how you figured that." The Heading module had it on
  Frame while `getHeadingModuleStyle` rendered it as `text-shadow` — and
  the mistake cost more than a heading: it left Frame as the module's only
  reason for a fourth axis, and that empty fourth column is what squeezed
  the drop-shadow controls into an unusable width.)* — **[eye]**

*Status:* the infrastructure is in (control, badge, rule). Which
settings across the 38 modules are theme-backed — and therefore move to
Advanced — is the follow-on pass the operator sequenced after this.

- **W7.** Spacing is **four sides, never a pair**, on every object —
  row, cell, module — for both quantities: **Top / Bottom / Left / Right
  Margin** and **Top / Bottom / Left / Right Padding**, always in that
  side order. No "Pad V", no "V Margin", no "Vertical Padding", no
  per-module invention. *(operator 8/10, widened to four sides 8/11:
  "standardize all objects on the Top/Bottom/Left/Right model")* —
  **[auto]**
  Helpers: `marginFields()` / `paddingFields()` in the settings schema,
  both built from the `MODULE_MARGIN_SIDES` / `MODULE_PADDING_SIDES`
  tables, so neither the names nor the order can drift.
  *Rationale for four over two: a pair cannot express the common case.
  A banner logo needed its top and bottom padding gone and its left
  padding kept, and the single control that could reach it took all four
  sides at once.*

- **W8.** A **size dropdown past 100px counts in fives** — pixels, not
  counts or angles. Spacing counts in fives at any range. *(operator
  8/12 on Site Search: "update any dropdown that lets you set the field
  width of something that would typically be more than 100px to
  increment by 5px instead of 1px"; widened to margins and padding the
  same night on Slideshow: "sizes incremented by 1 that should be 5")* —
  **[auto]** `node scripts/check_ui_doctrine.cjs` (W8), which reads both
  schema fields and JSX `<BuilderNumberSelectControl>` props.
  Full write-up, including the off-grid-display trap that comes with
  ever raising a step: `docs/MODULE_UI_DOCTRINE.md` §1a W8.

- **W9. THE CEILING RULE — no field spans its container. Every field
  carries a size constraint.** *(operator 8/12, on the Slideshow
  module: "Never, ever have text fields that stretch the full width of
  their container. Every field must have some kind of size
  constraint.")* — **[browser-check]** `npm run check:panels`

  W1 already forbade stretching a field to the widest available width,
  and it was still happening, because W1 had **no ceiling to check
  against** — only a habit. Three shapes had nothing bounding them at
  all: a `full` field (which exists precisely to span both lattice
  tracks), a bare `textarea`, and a cell of an item grid on a wide
  screen. The Slideshow editor was all three at once — a slide's image
  URL rendered about 2,000px wide, and the alt text under it did too.

  **The ceiling is one number, shared: `--builder-field-long-max`
  (560px) in `src/css/_variables.css`.** 560 because it holds the
  readable part of a URL and roughly a line of description. Never write
  a bigger number on an individual field — that is the per-field sizing
  W0 exists to stop, and `check:panels` fails on any control that
  renders wider.

  **This is a ceiling, not a width.** A control narrower than the cap —
  a `text-md` at 280px, a `label` at 230px — is untouched, because a cap
  can only ever lower a used width. And it does not weaken W0: inside a
  column every control still ends at the same x, since they all hit the
  same ceiling together.

  **Where the constraint comes from is the field's business.** A lattice
  column, an item-grid track, a width token, or the shared cap — any of
  them satisfies W9. What is forbidden is `max-width: none` on something
  that can grow, which is exactly what the lattice control rule and the
  `label.field` rule both declared before this.

  **A COMPOSITE control escapes the ceiling AND the stretch, and the two
  failures look nothing alike** (panel sweep 13/15, ticket 86bbjt1bd,
  2026-09-13). The lattice's control rule matches only DIRECT children of
  `.builder-module-field-control`, so anything that wraps its parts in an
  element of its own — `.builder-project-data-picker` is a select plus an
  optional "Custom…" input inside a `<span>` — is neither capped nor
  stretched. Panel sweep 15/15 found and bounded the first half of that:
  in Custom mode the span is 846px at 1440, it SETS the column's
  `max-content` control track, and every 560px-capped control beside it
  stops 286px short.

  **Capping it is only half the fix.** With no Custom input the same span
  is just the select at its own content width, and nothing stretches it —
  measured on blog-newsletter-subscribe's CRM Form: **226px in a 373px
  slot**, 147px short of the edge its Headline and Description reach. Same
  control, same row, opposite direction, and a cap cannot touch it. The
  fix is both together — `width: 100%` puts the block's right edge on the
  column's, `max-width` holds it to the ceiling — plus `flex: 1 1 auto` on
  the select, or filling the span only moves the notch inside it, which
  reads identically to the eye.

  **Neither half fails `check:panels`, and that is not a gap in the
  check.** Both were live on four and one panel respectively while the run
  came back green at all three widths, because the assertions compare
  controls WITHIN a column and the whole column moved together — W0
  holding perfectly while L8 was broken, exactly as L8's own `[eye]` tag
  says. Measure a composite control by hand; do not read a green sweep as
  covering it. Six panels still carry this live: blog-post-tags,
  blog-post-manager, site-search, event-manager, event-calendar,
  event-detail.

## C — Controls: pick the right one

*Umbrella: the control does the thinking, not the operator.*

- **C1.** When the valid values are knowable, use a **dropdown with
  presets**, not a free-form text field — include "Other"/"None" where
  they make sense. *(7/1 width/height presets; 6/30)* — **[eye]**
- **C2.** **Derived values are computed, not typed.** Picking a
  destination fills in its URL; the operator never hand-formats what the
  system already knows. *(6/30 "selecting the destination from a dropdown
  list, which will automatically format the URL")* — **[eye]**
- **C3.** Boolean settings read as **on/off** at a glance (checkbox or
  toggle). *(6/24 "Just an on/off toggle.")* — **[eye]** *(existing
  Show/Hide selects migrate as panels are touched — flag each in its PR)*
- **C4.** Every filter offers a **Clear**. *(7/2 "Looks like we need a
  'Clear' button, as the filter is sticking")* — **[eye]**
- **C5.** Multi-value inputs grow with an explicit **"+ Add …"**
  affordance. *(7/30 "Include an 'Add Recipient' link under the last form
  field")* — **[eye]**
- **C6.** **No dead controls, no redundant fields.** Every control changes
  something the renderer honors; duplicates are removed, not kept "just in
  case". *(7/1 "'content' field that doesn't do anything … remove it";
  6/28; 7/29; doctrine E7)* — **[eye]**
- **C9. Buttons: four kinds, two sizes.** The colour says what the button
  does, on every admin screen (UI normalization 4 of 10, task 86bcyrqb9):

  | Kind | Looks | Admin app (vanilla) | Builder (React) |
  |---|---|---|---|
  | Secondary | outlined, white | `btn` (the default) — `btn-ghost` is the same | `secondary-button` |
  | Main action | blue | `btn btn-primary` | `submit-button` |
  | Save | green | `btn btn-save` | `submit-button admin-save-button` |
  | Delete | red | `btn btn-danger` | `danger-button` |

  **One main action per screen**, and it is the "Create …"/"Add …" button
  in the heading row; Back, Cancel, Refresh, Import, Archives and the like
  are secondary. Every kind has a **hover colour** and a **disabled colour**
  — never a fade, on either. (The bare `button:hover { opacity: 0.8 }` in
  `_buttons.css` is scoped to `button:not(.btn)` for exactly this reason: at
  0,1,1 it outranked every `.btn` hover rule. The Builder kinds are plain
  `<button>`s without `.btn`, so that fade still reaches them; the Builder
  block in `_builder-react-overrides.css` sets `opacity: 1` on their hover,
  admin-only, so a client's published buttons are untouched. The same trap
  hides inside the system: a kind written at two classes, like
  `.btn.btn-ghost`, outranks the shared one-class outlined hover and
  disabled, so it needs its own — without them the ghost buttons had no
  hover and no disabled colour at all. And the old `.tiny-btn:disabled`
  fade now reaches only icon buttons and a `tiny-btn` without `.btn`.)
  A `<label>` or `<a>` wearing `.btn` is `box-sizing: border-box` like a
  real button, so it is the same height. **Two sizes:** normal, `--btn-height` (32px), and small,
  `--btn-height-sm` (24px) — `btn-sm`, for table rows and dense toolbars
  (`tiny-btn` and `btn-xs` mean the same). Never give a button its own
  height, padding or colour: a rule like `.page-heading-row button
  { min-height: 42px }` is how one job ended up 29px on one screen and 50px
  on another. Tokens in `_variables.css`; rules in `_buttons.css` (default
  colours, loads first) and `legacy.css` "THE BUTTON SYSTEM" (sizes and
  kinds, loads last); the Builder's admin-only block is in
  `_builder-react-overrides.css`. A client's published site keeps its own
  theme's buttons. *(operator 2026-11-05, approving the UI review: "I like
  all of them.")* — **[eye]**, sizes and colours are tokens

  **Apply, Remove, and where they sit.** An **Apply** button is the green
  **Save** kind: it writes the change, and it sits at the **right-hand end of
  its row**, in a form or a toolbar as much as in a dialog (SC-1129; add
  `btn-row-end` where the row does not already place it). A **Remove** button ("Remove link") is
  the red **Delete** kind. A dialog's or pop-up's buttons sit at the **right
  end of their row**, with the main action last (right-most). *(operator
  2026-12-20, SC-1128: "I lost three minutes because the Apply button was an
  obscure black color in an unexpected location. 'Apply' buttons should be
  green. Place the buttons on the right side of their row. Make the Remove
  link button red.")* — **[eye]**

  **Deliberately not in the four kinds:** square table icon buttons
  (`icon-btn` — a glyph, its own 36px square; it was the same height as a
  normal button until UI normalization 11 took normal to 32px, and it was
  deliberately left square and unchanged); the Builder and Docs diagram tiles; accordion headers
  and the Builder's panel-label pills; tab switchers (UI normalization 5
  owns those); colour swatches, font pickers and image pickers that show a
  value; and buttons a module renders on a client's site.

  **How tall boxes, buttons and table headings are (UI normalization 11,
  task 86bcz85k9).** Dane, 2026-11-05: *"reduce vertical padding in each
  form field, button, and CRUD header bar by 2px."* Each lost 2px at the top
  and 2px at the bottom, so 4px of height, and each is ONE token in
  `_variables.css` — change it there, never screen by screen:

  | What | Token | Admin app | Was |
  |---|---|---|---|
  | Form box (input, select, textarea) top/bottom padding | `--field-pad-y` | 0.55rem − 2px (6.8px) | 0.55rem (8.8px) |
  | Normal button height | `--btn-height` | 32px | 36px |
  | Small button height (`btn-sm`, `tiny-btn`, `btn-xs`) | `--btn-height-sm` | 24px | 28px |
  | Table heading row and filter/bulk-action row, top/bottom padding | `--table-head-pad-y` | 0.65rem − 2px (8.4px) | 0.65rem (10.4px) |

  A `.btn` has no vertical padding — its label is centred in a fixed height
  — so for buttons the 2px comes off the height. Table body rows keep
  0.65rem. **A client's live site keeps the old values:** `.builder-public-site`
  sets all four back, so published pages and the Builder's device preview
  are untouched. Screens that set their own box padding in a per-screen rule
  (Acquire's miner panels, the Campaigns combobox and a few others in
  `legacy.css`) still carry their own numbers; `_forms.css`'s
  `0.8rem 1rem` on `input` loses to `legacy.css` everywhere and sets nothing.
  — **[eye]**, measured with getComputedStyle at 1440
- **C7.** The reverse of C6: **every setting the renderer honors is
  reachable in the editor.** A missing control is a bug, not a gap.
  *(7/24 "I don't see a Horizontal Margin or a Section Width setting …
  What are we missing?")* — **[eye]**
- **C8.** The **same concept uses the same control everywhere** — one
  background picker, one color field, one margin pair, across all modules.
  *(7/1 "The backgrond selector on this is an older style. Upgrade the
  background selector in this module."; doctrine E1/E6)* — **[auto]**
- **C9.** **Switching views is a tab, and every tab looks alike.** A row
  of views (CRM's Contacts / Forms / Field Config, Outreach's channels, the
  Workspace's Templates / Modules / Pages) is `.tab-bar` holding
  `.tab-btn`s, from `src/css/_tabs.css`: plain text on one underline, the
  selected tab in the accent colour with a thick underline. A tab is
  **never** styled as a button — no `btn`, no `btn-primary`, no
  `submit-button` — because a filled box reads as an action, and the
  screen's one primary belongs to an action. In React mark it
  `role="tablist"` / `role="tab"` with `aria-selected`; the selected look
  keys off `aria-selected="true"` (or `.active`, which the frozen vanilla
  CRM screen toggles). Tab reaches each tab, Enter selects it. Tabs sit on
  their own row under the title, not among the title row's buttons.
  *(UI normalization 5 of 10, task 86bcyrqbb, 2026-11-05: "Switching views
  looks like three different controls across the app")* — **[eye]**

## T — Tables, lists, and CRUDs

*Umbrella: any list the operator will ever scroll is navigable — and no CRUD
is ever wider than the screen.*

- **T-1. A NAME IS NEVER TRUNCATED.** The name column is what the row is
  *for*; clipping it takes away the only thing the row is read for. Give it
  `1fr` and let it wrap (`overflow-wrap: anywhere`). An ellipsis on a name is
  a defect, not a density choice — buy the space from a fixed-width column, or
  from the container, never from the name. *(9/3, live tenant page, verbatim:
  "Notice in the Tag manager side that the columns are unnecessarily narrow,
  cutting off the words. **Don't do that.**" It had rendered "Tennis Cha…",
  "Delray Te…", "advanced…", "clay court…".)* Applies to any user-authored
  string that identifies a row — a tag, a title, a slug, a person's name.

- **T-2. When a manager for a sibling concept already exists, the new one
  takes its SHAPE.** Same table treatment, same header row, same action
  affordances, same form panel below. Two managers for two taxonomies on one
  page must not be two idioms; the operator learns the surface once.
  Deviate only where the data genuinely differs, and **say why in a comment**
  — the tag table carries three columns rather than the category table's four
  because a tag has no slug, description or colour, and inventing columns to
  match a shape is decoration. *(9/3, verbatim: "we already have a Category
  manager. What we need is the Tag manager that follows the same basic
  format." The first version had shipped a second, worse category list beside
  the real one on the same page.)*

- **T0. A CRUD never extends beyond the width of the screen.** The master
  rule of this section: it outranks every other width preference here, and
  "the data needs the room" is not an exception. Concretely — the page body
  never scrolls sideways, and nothing is reachable only by dragging the
  window. If the data genuinely cannot fit after the whole T7 ladder, the
  **table's own container** scrolls; the page never does. *(8/10 "The
  Builder:Pages CRUD currently extends beyond the width of the screen. This
  should never happen")* — **[browser-check]** `npm run check:screens`
  (`scripts/ui/check_screens.mjs`) drives the real app and asserts this per
  CRUD at 1280/1440/1920. Not in CI — CI has no browsers — so it is a
  command you run before shipping UI work, like `smoke_capture.mjs`.

- **T7. The width ladder.** When a CRUD is too wide, reclaim width in this
  order and **stop at the first rung that makes it fit**. The order is by
  what each step costs the operator: the early rungs cost nothing, the late
  ones cost visibility, and rung 12 is an admission that the earlier rungs
  were skipped. *(rungs 1, 4, 6 and 11 are the operator's own 8/10 list; the
  rest fill in around them. Ladder ratified 8/10, with truncation moved
  above wrapping by his ruling.)* — **[eye]**

  1. **Cut columns that are not needed.** *(operator step 1)* Costs nothing
     — the column was carrying no decision.
  2. **Move rarely-read fields off the row** into its detail/expand view or
     the edit form. Costs one click; loses no data.
  3. **Merge fields that read as one thing** into a single cell (title with
     its slug beneath; "Updated" carrying who and when).
  4. **Size columns to their content, not to a share of the table.**
     *(operator step 2)* A status column has no business being as wide as a
     title column. Costs nothing.
  5. **Reclaim the non-data width**: right-size the checkbox and actions
     columns, trim cell padding, drop decorative gutters. Costs nothing —
     this is chrome, not information.
  6. **Shorten the headings** to the shortest wording that still names the
     column unambiguously. *(operator step 3)* Never to a riddle.
  7. **Shorten the data itself** — compact dates ("Aug 9" over "August 9,
     2026, 3:04:22 PM"), relative times, numbers without noise. Full
     precision stays in the tooltip.
  8. **Turn enumerated values into icons or badges** — visibility, status,
     type — each with a tooltip and an accessible label.
  9. **Hide the least important columns at narrow breakpoints**, restoring
     them when there is room. Costs data on small screens only.
  10. **Truncate between words, with the full value one hover or click
      away.** Costs a cropped line and nothing else — the value is still one
      hover from the operator, which is why this outranks wrapping. Two
      conditions, both mandatory: the break falls **between words**, never
      through one (L4), and the full value is reachable. A mid-word crop or
      a truncation with no hover is a bug, not a fitted table. *(operator
      ruling 8/10)*
  11. **Wrap onto a second line.** *(operator step 4)* For values that must
      be readable at a glance rather than on hover. Below truncation
      deliberately — ragged row heights cost scannability on every row,
      while truncation costs one hover on the rare long value. *(operator
      ruling 8/10 moved this from rung 9 to here)*
  12. **Let the table's own container scroll sideways**, with the
      identifier column frozen. The last resort, and never the page body.

- **T10.** **Bulk actions live right-aligned in the filter row, above the
  Actions column.** One toolbar per CRUD (Publish / Archive / Delete /
  whatever the entity supports), on the filter row's last `<th>`, spanning
  whatever trailing columns it needs. Right-aligned so it lands over the
  Actions column — the same place the eye already goes for per-row actions,
  which is what makes "acts on the checked rows" read as the bulk twin of
  "acts on this row". *(8/10 "Bulk actions such as Delete, Publish, Archive,
  etc. should appear right-aligned in the filter bar, above the Actions
  column")* — **[browser-check]** `npm run check:screens` asserts
  `justify-content: flex-end` and that the toolbar stays inside its cell.
  Canonical markup: `<th class="crud-bulk-actions" colspan="N">` wrapping
  `<div class="crud-bulk-actions-row">`, styled once in
  `src/css/_tables.css`. Do **not** hand-roll a per-table variant, and do
  not name it `*-actions-cell` — that suffix is caught by the actions-column
  selector and centred, which is exactly how the Builder: Pages toolbar
  drifted out over the Updated column.
  Where a CRUD's bulk bar sits *above* its table rather than in a filter row
  (Acquire's YouTube Research panel, the AI Video Library), the same class
  applies: check-all on the left, actions right-aligned over the Actions
  column. The position differs; the alignment does not.
  *Swept 2026-08-10 — all six toolbars in the app now use this:* Builder
  Pages, Assets (filter + bulk), Acquire YouTube research / repository /
  comments, plus BlueSky discovery. Verified in the running app at 1440:
  every one right-aligned, none overflowing its cell, no page scrolling
  sideways. Two of those tables (YouTube repository and comments) still sit
  at T7 rung 12 — they scroll inside their own container — which is legal
  but means the earlier rungs were skipped; they are the next candidates
  for the ladder.

- **T11. One table look, and the column headings never scroll away.**
  Every admin table uses the canonical `_tables.css` treatment and nothing
  else: a black column-heading row with bold white text, a light-blue filter
  row above it where the table has filters, and data rows padded `0.5rem`
  top and bottom (the heading row keeps its own padding). Wrap the table in
  `.table-wrap` — that is what makes the heading row **sticky**: the wrap
  scrolls in both directions and stops at `max(20rem, 100vh - 10rem)`, and
  the heading row (not the filter row) sticks to its top, so on a long list
  the headings stay on screen however far down you go. Never put inline
  `style=""` padding, colours or sizes on a `<table>`, `<thead>`, `<th>` or
  `<td>`: an inline style beats the shared rule, and that is exactly how
  Training's tables ended up with **black headings on the black bar** —
  invisible — and taller rows than every other table. *(2026-11-05,
  UI normalization 8 of 10, task 86bcyrqbr: Builder › Pages ran about
  5,000px tall with its headings long gone off the top; it now caps at the
  screen with the headings pinned.)* Why the cap leaves 10rem free: the
  heading sticks to the top of the WRAP, so the wrap must fit on the screen
  along with whatever sits under it at the end of the page, or the page's
  last scroll position carries the headings off the top with it. —
  **[eye]**; measured with `getComputedStyle` and `elementFromPoint` at
  1280/1440/1920 when it shipped.
- **T8.** Every flex/grid ancestor of a table sets **`min-width: 0`**. A
  grid or flex child defaults to `min-content` and will happily push its
  container past the viewport — this is the most common cause of a CRUD
  that overflows despite the table itself being `width: 100%`. *(lesson of
  2026-08-10)* — **[TODO-check]**
- **T9.** **No hardcoded pixel `min-width` on a table.** It pins the CRUD
  wider than a laptop and defeats every rung of T7. `.polls-table` carries
  `min-width: 1180px`; `.builder-templates-table` happens to override it
  back to `100%`, so only tables that forget that second class are exposed
  — `builder-bulk-create-preview-table` and
  `builder-bulk-create-results-table` are exposed today. *(lesson of
  2026-08-10)* — **[TODO-check]**
- **T1.** Any list that can grow gets **search, filters, and sort**.
  Sorting is a **real `<button>` inside the heading cell**, and the `<th>` carries
  `aria-sort` (Alphire UX 8.7, SC-1179): it works from the keyboard, and the cell
  has no hover colour. Draw it with `App.setSortHeader` (vanilla) or `SortHeader`
  (React); blanks sort last both ways (`App.compareSortValues`).
  *(8/7 "hundreds and eventually thousands of modules. So a clear
  navigation system is essential … a text search field"; 7/23 the
  Facebook no-search rant)* — **[eye]**
- **T2.** Tables **fit the page**; the page body never scrolls sideways.
  *(8/6 "truncate the slug column so we can fit the whole table on the
  page"; doctrine R1)* — **[auto]** for the scroll container, **[eye]** for
  the rest.
  **Confirmed 8/10:** truncation stands, and it outranks wrapping — it is
  rung 10 of the T7 ladder, above wrap at 11. The one condition is that the
  full value stays reachable: *"Truncating is acceptable with the additional
  hover you suggested."* A truncated cell with no hover or click to the full
  value is a bug, not a fitted table. This closes the apparent conflict with
  the 8/10 "don't truncate" step, which the operator resolved in favor of
  truncate-then-wrap.
- **T3.** Every CRUD row carries its **full action set** with the standard
  icons — view, edit, delete; no missing verbs. *(7/22 "the whole Saved
  Cells CRUD doesn't have an edit icon")* — **[eye]**
- **T4.** **Identifiers are links** to the thing they name. *(8/6 "link
  the slug to the same page the eye icon links to")* — **[eye]**
- **T5.** Row actions use the **standard icon set**, not ad-hoc buttons.
  *(6/30 "Use the standard delete icon rather than a button"; doctrine §2
  tables)* — **[auto]** (`check_conventions.cjs`) + **[eye]**
- **T6.** Picker/palette icons are **large and meaningful** — they depict
  the type they stand for. *(8/7 "double the size of the icons and create
  icons for each one that represents the type of module it is")* — **[eye]**

## R — Readability and color

*Umbrella: everything legible, every state visible.*

- **R1.** Text is always readable against its background — **white-on-white
  (or near it) is a release-blocking bug.** *(7/24 "you've got the font in
  white, so I can't see the pages"; 7/20; 7/1 unwanted white hover)* —
  **[TODO-check]** (contrast lint on token pairs is feasible)
- **R2.** Color comes from **theme tokens**, never hardcoded hex; type
  sizes come from the **type scale**. *(doctrine R3/R8)* — **[auto]**
- **R3.** Focus and selection are **visibly marked**. *(6/28 "there is no
  3px green border around the Page title field, as request"; doctrine R6)*
  — **[eye]**
- **R4.** Hover states are designed, never accidental. *(7/1 "on mouseover
  we get a white background. I don't want that")* — **[eye]**

- **R9.** **High contrast between text and its background, always** —
  and every heading inside an editor is the **same dark blue**
  (`--builder-editor-heading`). Field labels share that colour and weight
  at normal size (`--builder-editor-label`). Muted grey on the builder's
  blue panels is the low-contrast pairing this rule exists to stop.
  *(operator 8/10: "we require high contrast between the background and
  the fonts. All headings within the editors should have the same dark
  blue color")* — **[eye]**, tokens are **[type]**-adjacent (named in
  `_variables.css`, so a drift is visible in one place)

- **R10.** **Every editor screen has the same three heading levels, one
  size each** — the UI normalization epic (tag `ui-normalization`), screen 1
  being the CRM form editor (task 86bcyny0m). Use the named sizes in
  `_variables.css`; never pick a size by hand for one of these:

  | Level | What it is | Token | Size | Weight |
  |---|---|---|---|---|
  | Column title | the heading over a column (Form Actions, Styles, Preview) | `--editor-title-size` | 20px (`--text-xl`) | 800 |
  | Item | a section inside a column (Border, Button, Team alerts) | `--editor-item-size` | ~17.6px (`--text-lg`) | 700 |
  | Sub-item | every setting's label under an item (Border Size, Form Name) | `--editor-subitem-size` | ~14.4px (`--text-base`) | 700 |

  A setting that stands alone with no sub-items of its own (Background
  Color, a colour box beside it) is an **item**. Every sub-item is the same
  size — no label is made smaller to fit a narrow row: if one would wrap,
  shorten its wording (L2, L3; "Field Alignment" became "Field Align").
  An explanation that made a label wrap ("optional — separate with commas")
  moves to its own small `.meta` line under the label. *(operator
  2026-11-04: "the font size of the items need to be a couple points bigger
  to distinguish them. Then the top-level headings … need to be a few points
  bigger")* — **[eye]**, sizes are tokens

- **R11.** **Every admin screen starts the same way: one title, its
  buttons on the same row, and at most one short grey line under it** —
  UI normalization 2 of 10 (task 86bcyrqaw). Markup, in `src/pages/*.html`:

  ```html
  <div class="page-heading-row">
    <h2>Section: Screen</h2>
    <div class="page-heading-actions">…buttons…</div>   <!-- optional -->
  </div>
  <p class="page-heading-desc">One sentence saying what this screen is for.</p>  <!-- optional -->
  ```

  - **Never two titles.** A React island that draws its own title row (the
    Builder editor on Builder › Workspace) takes the screen's title as a prop,
    and the shell prints none above it — it used to stack "Builder: Workspace"
    over "Page Builder".
  - The title is `--page-title-size` (24px); the description is
    `--page-desc-size` (~13px) in `--muted`. No screen sets its own title
    size — the per-screen overrides on Training and Messaging › Content are
    gone.
  - The description is **one sentence that fits one line** at desktop width
    (aim for 150 characters or fewer). At phone width it may wrap to two and is
    cut off after that. Anything longer is an explanation, not a description:
    it goes in an ordinary paragraph below.
  - Status lines that change (`No pages selected.`) are not descriptions and
    keep their own element.
  - **Nothing below the title may be bigger than it.** A card or section
    heading under the title row is an `h3` at `--editor-item-size` or smaller
    — Settings › Environment Configuration's 40px "Environment Variables"
    card heading read as the real title once the page title became 24px.
  - Shared content that opens with its own `<h1>` (the legal bodies, which are
    also the standalone `/privacy-policy` page) keeps it for the standalone
    page and hides it inside the admin app, where the title row is the title.

  *(operator 2026-11-05, on review ticket 86bcyp009: "I like all of them.")*
  — **[eye]**, sizes are tokens

- **R12.** **A section heading looks like one of R10's three levels, and
  nothing else** — UI normalization screen 3 (task 86bcyrqaz). Before it,
  the editors had four heading looks: small spaced capitals (Themes
  "PALETTE"), outlined pill badges (the Builder's "PAGES", "PAGE DETAILS"),
  plain bold (the CRM form editor), and big 24px card titles (Settings
  "Your Projects"). Now:

  - **No spaced capitals and no pill badge as a section heading.** Not
    `text-transform: uppercase` + `letter-spacing`, not a rounded tinted
    chip. A heading is the R10 size, its weight, and `--ink-primary`.
  - **Which level:** the heading of a card, pod or Builder panel is a
    **column title** (Palette, Page Details, Workspace, Your Projects,
    Admin Team). A group inside one is an **item** (Fonts, Colors,
    Project Logo, an Outreach stage name). One setting's label is a
    **sub-item** (Logo — Wide).
  - **Plain admin markup** (`src/pages/*.html`) uses the classes
    `.editor-title`, `.editor-item`, `.editor-subitem` from
    `_typography.css` instead of a bare `<h3>`, which is 1.5em by default.
    A component with its own heading class sets the token on that class.
  - **`.panel-label` is two things.** Inside a Builder admin panel
    (`.builder-toolbar-shell`) it is a column title; on a CLIENT site
    (poll and player-card headers) it is still a styled pill, and must stay
    one — so the heading rule is scoped to the toolbar shell, never to
    `.panel-label` alone. An open Builder panel keeps its white-on-blue
    header bar: there the heading is white, for contrast (R9's purpose).

  *(review ticket 86bcyp009, operator 2026-11-05: "I like all of them")* —
  **[eye]**, sizes are tokens

## S — System and structure

*Umbrella: every module familiar; nothing hand-rolled; nothing stale.*

- **S1.** Every settings panel is built from the **one shared system**
  (schema-generated or field strips) — so learning one module means
  knowing them all. *(8/7 "the user finds every single widget familiar in
  terms of structure and design"; doctrine E1)* — **[auto]**
- **S2.** Horizontal and vertical margin are offered **together**;
  universal chrome (visibility, vertical margin) is never duplicated
  per-module. *(doctrine E4/E6)* — **[auto]**
- **S3.** Sections and modules carry **human names** so pages are
  navigable in the Builder. *(7/17 "I am a fan of populating the section
  titles so future users can follow the builder much more easily")* —
  **[eye]**
- **S4.** **No stale UI**: old screens replaced by new ones are removed,
  not left reachable. *(7/23 "find any other areas where stale code is
  being shown instead of new code")* — **[eye]**
- **S5.** A layout the operator has specified for a panel (e.g. the 6/28
  blog-post-list three-column design) is **recorded here with the panel's
  name and never flattened by a later convention pass.** *(lesson of
  2026-08-09)* — **[eye]** · Registry: blog-post-list → 3 columns
  (general / Page Design / Card Appearance).
- **S6. The admin header is ONE row, 77px tall or less at 1440.** Logo,
  menu, name · Logout and the Projects button share one row
  (`--admin-header-height`, 76px — raised from 56 so the logo is readable,
  Dane 2026-11-05, task 86bcyyfex; rules in `src/css/_navigation.css`, scoped
  to `#appShell > header`). *(UI normalization 1 of 10, task 86bcyrqau: the
  logo band plus a separate menu bar took ~230px of every screen. Dane,
  2026-11-05: "I like all of them.")* — **[eye]**
  - The menu lives INSIDE `<header>` in `src/layout.html`. A new top-level
    menu item costs ~70px of a row that has almost nothing to spare at 1440 with
    the worst-case name and project label measured — so adding one means
    taking width from somewhere else, or accepting a second row below
    ~1440 (the header wraps rather than scrolling sideways, UI_RULES T0).
  - Menu text is `--text-sm` with 0.35rem sides; the logo is 56px tall
    (10px above and below) with the image's blank right strip cropped off; the
    user's name is capped at 7.75rem and a project shown by name at 6rem, both
    ending in "…". Those four numbers are what make the worst case fit.
  - At 720px and below the menu folds behind a **Menu** button and opens as
    a full-width stacked list under the header (opened `#topNav`: left 0,
    width = the screen). Any rule
    that changes the opened menu's size must name the OPEN selector
    (`header.admin-menu-open > .top-nav`) as well, or the base layer's open
    rule outranks it — round 1 of review found the menu squeezed into a
    267px column beside the logo that way.
  - **Parents keep the phone menu open.** Only a tap that goes somewhere
    final closes it: a sub-item (`a.submenu-link`) or a top-level link with
    no sub-menu (Channels, Campaigns). Tapping a parent (Builder, Contacts,
    Settings…) leaves it open with its sub-items listed, or a phone can never
    reach CRM, Site Import or any other sub-item — round 2 of review found
    exactly that. The sub-items sit in normal flow under their parent
    (`.submenu { position: static }` in the 720px block), never at the
    desktop `top: 100%`, which painted them over the next items.
  - A view that hides `#topNav` on purpose (`no-workspace-view`,
    `project-admin-view`, `public-legal-view`) hides the Menu button too; a
    new such view adds itself to that rule at the end of `_navigation.css`.
  - The header is not sticky. Anything that sticks to the top of a page
    sticks to the viewport, so nothing hides behind it.
- **S7. Say each thing once.** A list of records lives on ONE screen; any
  other screen that wants to mention it links there instead of repeating it.
  And **no screen carries a button that leads to itself** — a "Back To X"
  on screen X, or a hub tile pointing at the hub. A button that closes a
  panel on the same screen says what it does (**Cancel**), not where it goes.
  *(UI normalization 10 of 10, task 86bcyrqbv: projects were listed three
  times — the Settings › Projects table, a "Your Projects" card under it, and
  "My Projects" on Profile — and Settings › Projects had "Back To Projects".
  The table keeps the list, its Set Active button replaces the card's
  Active Project picker, and Profile links to it. Docs' "Docs" tile, which
  opened Docs, went the same way. Dane, 2026-11-05: "I like all of them.")* —
  **[eye]** · Check: `src/pages/*.html` — no `setActivePage('X')` inside
  `<section id="X">`.
- **S8. A landing page of links is compact.** Link tiles sit in a grid that
  is as tall as its tiles (`.builder-flow-map`: `auto-fill`, 170–210px tiles,
  `--space-4` gap, title at `--editor-item-size`), never inside a big
  bordered box with the tiles placed absolutely in it. *(Same ticket: the
  Builder landing was a 560px-tall card holding five link words.)* —
  **[eye]**
- **S9. Messages appear ONCE, in one strip that never covers the work.**
  Every admin message — `App.notify(text, isError)` and
  `App.components.Toast.*` — lands in `#appMessageStrip`, the strip between
  the header and `<main>` in `src/layout.html`. It is in the page's normal
  flow, so it pushes the page down rather than floating over it: no table row
  or button can ever sit underneath it. Empty, it takes no space.
  *(UI normalization 9 of 10, task 86bcyrqbu: every error showed twice, as a
  floating box AND a pink bar pinned over the bottom 40–60px of the screen,
  covering the last table rows on Pages, Training and Themes. Dane,
  2026-11-05: "I like all of them.")* — **[eye]**
  - One message at a time; a new one replaces the old.
  - Errors stay until dismissed with ×; success and info close by themselves
    after 4 seconds and can be dismissed sooner.
  - If the strip is scrolled out of view when a message arrives, the page
    scrolls just far enough to show it — a message nobody sees is the same
    defect as no message.
  - Never add a second message surface (a fixed-position bar, a corner
    toast). The one exception is `App.components.SavedNotice`, the
    confirmation card after a form's Save, which fades on its own and has no
    close button by design (task 86bcyjag0).
  - Styles: `.c-message-strip*` in `src/css/legacy.css`; behaviour:
    `App.components.Toast` in `public/js/components.js`.

## P — Published page (rendered module) rules

The full rendered-UI ruleset lives in `docs/MODULE_UI_DOCTRINE.md` §1b
(R1–R8: base-layer layout, overrides file, tokens, empty states, three
viewport widths, accessibility, sanitized HTML, type scale). Operator
additions recorded so far:

- **P1.** List bullets single-spaced globally. *(7/23)* — **[eye]**
- **P2.** Sections support **constrained vs full width**, and adjacent
  sections can share a continuous full-width background. *(7/24)* —
  shipped as `widthMode` (PR #32); section-linking still open
- **P3.** Language switcher renders as **text buttons** ("English" /
  "Espanol"), never flag images. *(7/17; regression re-fixed 7/22)* —
  **[eye]**

---

## Violations already on the books (found 2026-08-09, to fix first)

The full audit lives in `docs/UI_RULES_AUDIT.md` (rule-by-rule
cross-reference + 13-fix plan). Original list, with status:

1. **W4**: tractor-nav sliders span the panel (audit confirmed ×3 —
   Inner Opacity, Transition, Curve; range inputs have no width rule).
2. **D2/D3**: converted panels stack short rows down the left edge —
   the schema generator needs multi-column group layout (D4) before the
   panels can honor D1/D2.
3. **S5**: blog-post-list lost its three-column layout in the sweep —
   restore it (needs D4 first).

**Operator rulings 2026-08-09 (all three open questions closed):**
- blog-post-list's half-built fields: **wire them up** — done for
  postTitle (renders the list heading) and postSlug (names the post-view
  page; replaces the old page-URL field per 6/28). popularityFilter needs
  post view/like tracking that has never existed — control removed until
  the tracking feature ships (Dev Backlog); wiring a sort with no data
  would just be new C6 theater.
- L6 **applies to card managers** — breadcrumb + feature-cards converted
  to `.builder-item-grid` titled grids (done).
- heading horizontal margin: **add capability** — done end to end
  (renderer + normalization + paired control); E4 now gates repo-wide
  with the Top/Bottom split accepted as the vertical side.
4. ~~Field-strip labels render red-ish~~ — investigated 2026-08-09 and
   **withdrawn**: pixel-sampling the screenshot found zero red-dominant
   pixels; the labels are the standard muted token. (Kept as a record that
   suspected violations get verified, not assumed.)

## Checking these rules

Most of section T is about geometry, which cannot be read off the source —
four layout bugs on 2026-08-09/10 were diagnosed wrongly from the CSS and
only fell out once the running app was measured. So:

```
npm run dev                 # in another shell
npm run seed:ui-fixture     # once: a local project of deliberately awful content
export UI_HARNESS_PROJECT_ID=<the id it prints>
npm run check:screens       # T0 + T10 across every CRUD at 1280/1440/1920
```

`scripts/ui/check_screens.mjs` carries the registry of screens — adding one
is a line. It writes screenshots to `.ui-check/` and says so on every run,
because **assertions only check what someone thought to assert**: an Assets
toolbar passed every numeric check while stacking its buttons into a ragged
column, and a sweep once reported a confident "12/12 conform" while
measuring the same three toolbars four times. Zero failures is an
invitation to look at the screenshots, not a substitute for it.

## How this list grows

New operator statement → lands here as a numbered rule with its quote and
date → gets a checker where possible (status upgrades from `[TODO-check]`
to `[auto]`) → panels are re-swept against it. **The list only gains rules;
removing or weakening one takes an explicit operator decision recorded in
the rule's annotation.**
