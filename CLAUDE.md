# Starcaster — repo invariants

Read this file plus the `CLAUDE.md` nearest the files you are editing
(`components/`, `src/css/`, `routes/`, `public/js/`, `lib/builder-client/`).
Architecture, known issues, and roadmap: `docs/FABLE_OVERHAUL_PLAN.md`.
Every prompt Dane has given in a thread, verbatim, with what it produced:
`docs/OPERATOR_PROMPTS.md` (written by `/doc-it`).
The admin screens' Alphire UX base values, and the fence that keeps them off
clients' published pages: `docs/ALPHIRE_UX.md`.
**Hard-won rules, each with the incident that produced it: `docs/DOCTRINE.md`.**
Read it before diagnosing a "it worked yesterday" failure, writing an error
message, adding a check that could silently not run, or reporting that
something is done.

## IMPORTANT: Coach the operator

The operator (Dane) directs this project but is not a career programmer —
his background is hands-on HTML/LAMP-era building, and modern dev jargon
does not land. Every agent working here must:

- **Use plain language.** Explain any technical term the first time it
  matters ("a branch is a separate copy of the code you can work on
  without touching the live site"). Never bury a decision in jargon.
- **Coach in the moment, kindly.** When he is about to do something risky
  (working directly on the live `main` branch, pushing without a passing
  build, running two tasks in the same folder), say so plainly, explain
  the risk in one sentence, and offer the safer step as a ready-to-run
  command with a one-line note on what it does.
- **Prompt, don't assume.** He has asked to be trained in best practices
  as work proceeds. Treat that coaching as part of every task's
  deliverable — not an interruption or an afterthought.
- **Do the housekeeping silently.** Merged worktrees, stale branches,
  asset-stamp conflicts, missing generated artifacts, scratch files: clean
  them up as you go, without asking and without a section explaining it.
  He has given blanket authorization (`docs/DOCTRINE.md` §6.4). The one
  thing that earns an interruption is **him** actively causing a problem —
  then say so immediately and completely. Everything else is a chore, and
  chores are silent.

- **CC runs the operational commands.** Scripts, `doppler run`, SSH to the
  Mini, publishing: the agent session runs them and reports the outcome in
  plain English. Handing him a command to paste is itself a claim that CC
  cannot run it, and he reads it that way every time. There are four
  exceptions — a real secret VALUE (`docs/DOCTRINE.md` §4.1), a billing
  screen, a browser login, and a decision that is genuinely his — and a
  hand-off **names which one applies**. A gate or permission refusal is not
  one of them: it refused one call, not the session, so retry it when the
  step actually comes and say so in one line if it is refused again. And
  never leave a production fix as a two-step for him — if a script has a dry
  run and an `--apply`, run both and report what changed. He has raised this
  three times (2026-08-07, 08-23, 08-30); the incident is
  `docs/DOCTRINE.md` §6.9.

- **A person is a human being. An agent is not.** `person` and `human` mean
  Dane, or another actual human. An agent session is an **agent session** —
  never a person, a human, somebody, or anyone. He has raised this at least
  three times and it is not a style note: it is the answer to *whose hands
  does this need, and are they mine?* Saying an automation "asked a person"
  when it posted a request for an agent session told him he was the blocker
  when he was not, and hid the fact that nothing was listening — four days
  on ticket 86bbmfc15. The rule and its guardrail (a hand-off names the
  actor; passive voice implying an unnamed one is itself the defect) are
  `docs/DOCTRINE.md` §2.5, ratified in vault `doctrine/TERMINOLOGY.md`.
  Do not over-correct: most existing uses mean a human and are right.

StarCaster (company: Alphire) is a multi-tenant platform: an admin SPA plus a
visual site Builder whose published pages serve as tenant public sites on
custom domains. Backend is Node with a shared dispatcher `routes/index.js`
(`server.js` locally, `api/[...slug].js` on Vercel). Database is Supabase
Postgres. Admin UI is split between a frozen vanilla-JS app (`public/js/`)
and the React/TypeScript builder (`components/` + `lib/builder-client/`).

## Generated files — never hand-edit, never commit

These are **gitignored build artifacts**. Edit the source, run the rebuild
command so your local app reflects the change — but do NOT commit them;
Vercel and CI regenerate everything from source via `npm run build`.
A PreToolUse hook blocks direct edits; the conventions checker blocks
commits of them. After a fresh clone, run `npm run build` once to create
them locally.

| Artifact | Source | Rebuild |
|---|---|---|
| `public/app-shell.html` | `src/layout.html` + `src/pages/**` | `npm run build:html` |
| `public/about.html`, `site.html`, `explore.html`, `builder-preview.html` | `src/static-pages/*` | `npm run build:html` |
| `public/privacy-policy.html`, `terms-of-service.html`, `data-deletion.html` | `src/legal/*` | `npm run build:html` |
| `public/styles.css` | `src/css/main.css` + partials | `npm run build:css` |
| `public/builder-bundle.js` | `builder-react-entry.tsx`, `components/**`, `lib/builder-client/**` | `npm run build:builder` |
| `public/bundle.js` | `react-entry.js` + campaigns components | `npx esbuild react-entry.js --bundle --outfile=public/bundle.js --loader:.js=jsx` |
| `public/js/richtext-vendor.js` | `public/js/richtext-vendor-entry.js` | `npm run build:richtext` |
| `public/word-cloud-readers.js` | `lib/builder-client/word-cloud-readers-entry.ts` | `npm run build:word-cloud-readers` |
| `lib/builder/template.js`, `lib/builder/email-template.js`, `lib/builder/template-frame.js` | `lib/builder-client/builder-template.ts`, `builder-email-template.ts`, `builder-template-frame.ts` | `npm run build:builder-template` |
| `lib/builder/email-render.js` | builder-client sources | `npm run build:builder-email-render` |
| `lib/site-import/dist/*.js` | `lib/site-import/*.ts` | `npm run build:site-import` |
| `lib/build-stamp.json` | `scripts/write_build_stamp.mjs` (records build time) | `npm run build:stamp` |

**No committed file carries a `?v=` hash** (2026-08-24, tasks 86bbkh1nn +
86bbkh288). Sources keep bare asset references; the build applies content
hashes to the generated, gitignored outputs in `public/`. To edit About, Site,
Explore or the builder preview page, edit `src/static-pages/*` and run
`npm run build:html`. This closed the whole class of `?v=` trouble — pin merge
conflicts, stale pins after catch-up merges, and GitHub's phantom conflicts —
and retired the `asset-pins` merge driver with it. CI enforces the invariant
directly: a clean build must not modify any tracked file.

**`src/layout.html` is no longer pinned** (2026-08-24, task 86bbkh1nn). Its
asset references are bare in source; the hashes are applied to the file the
build produces, `public/app-shell.html`, which is gitignored. Removing it from
the pin targets left that generated shell **byte-identical**, which is the
proof the source pins were pure redundancy — they were re-derived on the output
every build, while making the busiest file in the repo change on every asset
change. That is where most `?v=` merge conflicts, stale-pin CI failures and
phantom GitHub conflicts came from. Four committed files still carry pins
(`public/about.html`, `site.html`, `builder-preview.html`, `explore.html`);
task 86bbkh288 removes those too, and with them the merge driver and the
clean-build CI check.

### The other kind: committed, but regenerated wholesale

The table above is gitignored artifacts, which are easy to spot. There is a
second, nastier category — files that **are** committed and look completely
ordinary, but a script rewrites them end to end:

| File | Regenerated by | Put hand-written rules in |
|---|---|---|
| `src/css/_builder-react.css` | `npm run extract:builder-css` | `src/css/_builder-react-overrides.css` |

An edit here is not wiped on the next build — it survives, ships, works, and
then disappears whenever someone regenerates. Nothing tests CSS, so the
deletion is silent: commit `2bd3018` took the CRM modal styles out this way
and Contacts delete was broken for a month. The same commit also took out
the rule that let a Button's Alignment move the button (`77b0738a`, June
14), and no button could be centred on any site until 2026-10-09 — three
months, found by the operator, because nothing measured WHERE a button
was. Two render contracts measure it now (`button-centered-…`,
`button-right-aligned-…` in `scripts/ui/render-contracts.mjs`). The same PreToolUse hook blocks
these edits now, and `check_conventions.cjs` blocks the commit behind it.

## Landmines

1. **Builder module types need dual registration.** After editing
   `lib/builder-client/builder-template.ts`, run
   `npm run build:builder-template`. If the server bundle
   (`lib/builder/template.js`) doesn't know a module type, it silently
   coerces it to `"text"` on every page load.
2. **`App.els` is a static registry.** New DOM element ids used by vanilla
   JS must be registered in `App.els` in `public/js/core.js`, or `els.*`
   returns `undefined` at runtime with no error.
3. **`public/js/` is frozen.** Bugfixes only. New admin UI is React
   (`components/` + `lib/builder-client/`). Never add new files there.
4. **`main` auto-deploys to production.** Run the full `npm run build` and
   `npm run typecheck` before any push to main.
5. **Staging is whole-file.** `git add <file>` stages ALL uncommitted edits
   in that file, not just yours. Inspect `git diff --cached` before
   committing; the working tree often carries someone else's pending edits.
6. **Never write `data/*.json` from production code paths.** Vercel's
   filesystem is read-only; writes silently vanish. Use Supabase.
7. **Never expose `SUPABASE_SERVICE_KEY` (or any secret) to the browser.**
8. **`?v=` asset pins come from built files, not from source — and they only
   exist on generated, gitignored files** (since 2026-08-24, task 86bbkh288;
   before that they were committed, and were the largest source of phantom
   conflicts and stale-pin CI failures in the repo's history). Never hand-edit
   a `?v=` value, and never commit a file that carries one — CI fails if a
   clean build modifies any tracked file.
   The same hash also breaks if the FOLDER reaches its dependencies oddly:
   esbuild stamps each bundled module's path into the output as a comment, so
   a worktree whose `node_modules` is a symlink to another checkout emitted
   `../../../node_modules/...` and pinned a hash no clean build could
   reproduce (PR #149). Every build script now shares
   `scripts/esbuild-common.mjs` (`--preserve-symlinks`), and
   `npm run check:build-paths` fails the commit if any artifact still points
   outside the repo. If CI rejects pins on files you never touched, run that
   check — the answer is almost always your folder, not your change.
9. **`public/js/` is parsed by nothing but the browser.** It is excluded from
   `tsconfig.json`, has no linter, and loads as plain `<script src>` tags
   rather than being bundled — so unlike `components/` (bundled) and
   `routes/`+`lib/` (required by the node tests), a syntax error there reaches
   production. And a syntax error discards the WHOLE file, so every function
   it defines goes silently dead. `npm run check:syntax` now gates this in
   pre-commit and CI, but it catches syntax only: a typo like
   `App.assset.foo()` still parses and fails at runtime. Open the app and
   check the browser console after editing these files.
   **`scripts/` and `lib/` have the same hole**, and it is worse there because
   most of those files are one-shot tools nothing imports, so no test executes
   them. On 2026-08-30 a "keep both sides" merge resolution fused two
   statements in `scripts/clickup_direct.mjs` — valid to git, a SyntaxError to
   node, and it would have stopped every loop pass on line 1 with no verdict
   written anywhere. `check:syntax` now parses every hand-written
   `.js`/`.mjs`/`.cjs` under both (generated artifacts excluded — landmine 14
   means they do not exist at CI time). `docs/DOCTRINE.md` §6.7.
10. **Vercel bakes env vars in at build time.** Editing one in the dashboard
    does NOT reach the deployment already serving traffic — it takes a redeploy.
    So "the value is wrong" and "the value is right but not live" look
    identical. This cost an hour on 2026-07-29; before suspecting a credential,
    compare the build time (`lib/buildInfo.js`) with when the variable changed.
11. **`checkEndpointLimit` returns `true` when it has ALREADY sent a 429.**
    `if (checkEndpointLimit(...)) return true;` is correct. The inverted form
    bails out of every normal request and writes nothing at all — status 0,
    empty body, a completely dead endpoint that still looks fine in review.

12. **A tenant-scoped table needs BOTH `project_id` and `owner_user_id`.**
    `lib/projectScope.js` decides whether to stamp a tenant by probing the
    table for both (`select=project_id,owner_user_id`). A table carrying only
    `project_id` fails that probe, and `scopedInsertRow` quietly stops stamping
    **either** column — the insert still succeeds, nothing errors, and the rows
    land with no tenant.
    It cost twice on 2026-08-16. `builder_published_pages` wrote ten rows with
    a blank `project_id` and every published page then read back as
    unpublished — caught in minutes because the feature visibly did not work.
    `builder_page_revisions` had the same gap since it shipped and nobody
    noticed for two days, because its reads filter by `page_id` and skip the
    project scope too, so Page History behaved perfectly while all 550
    production rows sat untenanted.
    **The visible failure is the lucky one.** If a new table is scoped, give it
    both columns; if a store writes through `scopedInsertRow`, check the rows
    afterwards rather than trusting the insert's success.
    A dozen older tables still have this gap (`git grep -l 'project_id text'
    docs/SQL | xargs grep -L owner_user_id`); they are only a problem where a
    store actually uses `scopedInsertRow`.
12. **Store calls take the limit FIRST and return an envelope.**
    `listPages(limit, scope)` — `listPages(scope)` reads the scope as a limit
    and returns **every project's pages**, which is a tenant leak that looks
    like a successful query. Every store returns `{ ok, status, data }`, never
    the row: `job.status` off the envelope is `200`, so a complete job reads
    as status "200". Unwrap with a `must(res, what)` helper.
13. **A page write takes `layoutSections` as the ARRAY of sections**, not the
    `{ sections: [...] }` shape the column stores. The wrong shape does not
    throw — the serializer reads no sections and writes an **empty page**.
    Fourteen pages were emptied that way on 2026-08-16, every write reporting
    success. Spread the page (`{ ...page, layoutSections: next }`) so
    `pageBackground` and `theme` are not reset, and read the page back after
    writing before you touch the next one.
14. **A vitest test must not require a generated server lib.** CI runs
    `npx vitest run` BEFORE `npm run build`, so anything under `lib/builder/`
    (`template.js`, `document.js` → `./template`, …) does not exist at vitest
    time — a test reaching it passes locally forever and fails CI forever
    (PR #343). vitest (`components/**`, `lib/builder-client/**`) tests TS
    sources only; a test needing a generated lib goes in the node suite
    (`scripts/builder/*.test.js`, run after the build). Enforced by
    `check_vitest_generated_lib.cjs`; full story in `docs/DOCTRINE.md` §5.18.
15. **An upsert needs `Prefer: resolution=merge-duplicates`, and a store must
    not fall back when the database REFUSED.** `on_conflict=<col>` only names
    the column — PostgREST merges a conflicting row solely when asked, so the
    first save for a tenant inserts and every save after it returns 409. That
    alone would be loud; what hides it is a store that catches the failure,
    writes the local JSON file and returns the merged value, so the API answers
    **200 with the caller's own input** while the database keeps the old row
    (and on Vercel the file write vanishes — landmine 6). The blog card template
    was frozen in production from 2026-06-30 until 2026-09-02 that way, with
    every save reporting success. A fallback path is for the store being
    ABSENT, never for it refusing. `docs/DOCTRINE.md` §5.21.
16. **`POST /api/builder/publish` publishes EVERYTHING pending unless you name
    the pages**, newest draft first. Any caller that means "put *these* pages
    live" must send `pageIds`, or a routine edit puts every unrelated
    half-finished draft in the project in front of visitors. An **empty**
    `pageIds` means nothing, not everything — `if (pageIds.length)` reads it as
    "no filter" and publishes the site; the rule is one tested function
    (`selectPagesToPublish`). And reach the route through `builderAdminFetch`
    (`/api/admin/publish`): an unmapped path falls through to a plain `fetch`
    with neither the prefix nor the project-scope headers, and that 404 reads
    as a missing feature. `docs/SAVED_SECTIONS.md` §2a.
17. **A verdict evaluated per COPY must not be reported per PAGE.** A page can
    hold several copies of one saved section, so `.some(drifted)` and
    `.every(drifted)` are different questions and neither is what "drifted
    pages" means on its own. Two 2026-09-03 bugs were that one slip: a dialog
    named a page as left alone and then published it, and a save reported an
    edit as overwritten while it sat untouched. No test could catch either —
    every fixture gave each page one copy. `docs/DOCTRINE.md` §5.30.

16. **A module's empty-state text renders on the CLIENT'S LIVE SITE.** "Set a
    Form ID in module settings", "Add tags in the Messaging section", "Add posts
    in module settings" — all written for whoever is building the page, all
    shipping to visitors who have no module settings and nothing to act on. Six
    were live on a client's blog on 2026-09-03, and two of those had been fixed
    hours earlier the same day and came straight back.
    Any builder-facing note goes inside `<BuilderOnlyNote liveSite={liveSite}>`,
    which renders null on a published page; **`npm run check:builder-notes`**
    blocks the commit and the build otherwise. And where the note is ALL the
    module would render, return `null` on a live site — a lone heading over
    empty space is the same defect, and is what "it flashes and disappears"
    looks like. `docs/DOCTRINE.md` §5.29.

17. **An empty screen that does not say WHY reads as a broken one.** Three
    "bugs" reported in one day were correct code with an unexplained empty
    state: a tag page whose 13 posts were all drafts, a related-posts module
    matching on categories no post has, a filter naming a tag nothing carries.
    The operator cannot read the database, so *empty* and *broken* are the same
    picture. Name the value and the cause — "No posts tagged 'junior tennis'",
    "this post is not in any category" — and where two screens count the same
    thing differently, each says what it counts. `docs/DOCTRINE.md` §5.31.

18. **No blog post anywhere has a category** (true as of 2026-09-03).
    `blog_post_categories` holds 0 rows across every project, because the post
    editor's Categories field never saved — it holds slugs, the API takes ids,
    and the payload sent a string where `Array.isArray` was required. Fixed
    going forward in #568; no historic post has one. So anything matching posts
    BY CATEGORY finds nothing on every site — which is what made the
    "You Might Also Like" module, whose default `matchBy` is `categories`,
    render nothing everywhere. Match by **tags** works.

19. **Link to one of our records by its id, never by a copy of its name or
    address.** A copied slug works the day it is saved and breaks silently the
    day the page is renamed — a form's "After submit" page did exactly that
    until 2026-11-03. Store the id; resolve it when shown or used.
    `docs/DOCTRINE.md` §5.34.

20. **No live site has a Booking Manager page** (true as of 2026-12-15). The
    page and its menu link are created when a site's admin area is first set
    up, and both sites that have one (Marinoff & Associates, Delray Beach
    Tennis Center) were set up before it shipped on 2026-11-24. Nothing was
    lost: it is a new feature no existing site was ever given. So no booking
    has been made and no Google Calendar connected on the live site. The fix
    is SC-1051; Dane chose his own site, Dane of Earth, as the first.
    `docs/DOCTRINE.md` §5.38. How the Google Calendar sign-in app is set up,
    and what is still unproven: `docs/GOOGLE_CALENDAR_SIGN_IN.md`.

## Working locally

Production is not where you find out whether something works. Full guide:
**`docs/LOCAL_DEVELOPMENT.md`**.

```
npm run doctor        # what is up, what is stale, which database am I on
npm run env:local     # a NEW worktree: point it at this machine's database
npm run db:refresh    # make this copy match production (about two minutes)
npm run db:use        # which database am I on? add local/cloud to switch
npm run schema:check  # has production's structure moved away from the record?
npm run sql:unapplied # does production have every table/column docs/SQL declares?
```

Those last two answer different questions. `schema:check` compares production
with a snapshot of production, so a merged docs/SQL file nobody ever ran
passes it perfectly — on 2026-10-28 sixteen such files broke Outreach and the
sign-in window on the live site, unnoticed for two weeks. `sql:unapplied`
runs on the relay's wake and posts each unapplied file to the bus once a day
until production has it (task 86bcu8ftx). The scheduled pass reads production
at most once an hour, or at once when docs/SQL changed; `--force` reads now
(SC-1042). A gap that is deliberate goes in
`EXPLAINED` in `lib/unappliedSql.js` with its reason.
The same wake rewrites the tracker ticket **SQL waiting for you** (SC-823 today,
in the StarCaster project beside the bus's *Team chat*) and assigns Dane while
anything is waiting, because he is the one who runs it and the bus
never reaches him (task 86bcwam1k). Give every new docs/SQL file a
`-- FEATURE: <what breaks without it, in plain words>` header line — that is
what the ticket tells him — and a `-- RUN AFTER docs/SQL/<file>` line when it
needs another file first.

**Before working for a client project, read its context:** `npm run context -- dump --project <slug>` prints the notes the operator keeps on Assets › Context (brand voice, rules, background). Exit 2 means it could not be read, never "none" — `docs/CONTEXT_LIBRARY.md`.

`npm run broken-links` is the same shape for client sites (task 86bcxn69z): a
read-only pass over every project's pages, saved sections and forms that names
each link pointing at a page that no longer exists. Once a week on the relay's
wake it rewrites the tracker ticket **Broken links on client sites** (SC-824
today, StarCaster project), Dane assigned only
while it lists something; a project it could not read is named, never counted
as clean. The scan is `lib/pageInboundLinks.js`, and the delete warning on
Builder › Pages calls the same one — a setting that starts holding page links
is one entry in its `LINK_SETTINGS` / `LIST_LINK_SETTINGS`.

The admin app carries a strip across the top saying which database it is
talking to, `npm run dev` refuses to start against the live one without
`ALLOW_CLOUD_DEV=1`, and all three read the same classifier
(`lib/environmentBanner.js`) so they cannot disagree.

**A fresh worktree has no settings file, so run `npm run env:local` in it
first.** It writes one pointed at the Supabase on this machine, using the
development defaults `supabase status` prints — no live credential is involved,
so an agent may run it. This is what makes `check:panels` runnable in a
worktree; the old advice (`cp ../../../.env.local .`) was a live-secret copy an
agent may not perform, which left the one gate CI cannot run also unrunnable by
an unattended pass.

**`db:refresh` costs production disk IO.** Six runs in one day exhausted the
budget and left every tenant site down on 2026-08-17 (`docs/DOCTRINE.md` §1.5).
Weekly is the rhythm; `doctor` says when you have drifted.

## Some jobs run on exactly one machine

There is more than one machine now, and three jobs are not safe to run twice
at once: **`bus-relay`** (two relays both post the same comment), **`db:refresh`**
(Supabase disk IO is one budget for the whole company — six runs in a day took
every client site down on 2026-08-17) and **the loop skills** (claiming a
ticket is check-then-act, which is only sound with a single claimant).

Which machine owns which job is a committed table in **`lib/nodeRoles.js`**,
and every one of those jobs asks it first. Moving a job to another machine is
a one-line edit there plus a commit — deliberately reviewable, rather than a
setting somebody flips on one machine at 2am.

```
npm run node:whoami          # which machine is this, and what may it run
npm run node:owns -- <job>   # 0 = yes, 3 = another machine's job, 1 = cannot tell
npm run doctor:node          # is this MACHINE a valid node? (read-only, safe anywhere)
npm run node:verify          # did this machine's jobs come back after it restarted?
npm run provision:node       # what would it take to make it one? (dry run)
```

**Standing a new machine up is a script, not a document**
(`docs/NODE_PROVISIONING.md`). `doctor:node` is to a machine what `doctor` is to
a folder: identity, toolchain, checkouts, config and schedules, each answered
PASS / FAIL / **CANNOT TELL** — never a pass for a check that could not run.
`provision:node` fixes what a script is allowed to fix and prints the rest as
`::: PROMPT FOR DANE :::` blocks; it is a dry run unless you add `--apply`.
The two are separate programs on purpose — a provisioner that graded its own
work would grade it by the assumptions it acted on — but they read ONE inventory
(`lib/nodeProvision.js`), because two definitions of "provisioned" disagree
quietly. **Installing the pulse schedules still reports CANNOT DO YET on every
run**, and the reason changed on 2026-09-12: Slice B (`86bbh9kh2`) exists now —
pulse's `bin/install-launchd.sh` generates each plist from the machine it runs
on — but it lives in the *pulse* repo, and this provisioner resolves an installer
path inside the starcaster checkout. So it cannot call it, and says so rather
than claiming it could: a green check on a machine that runs no jobs is the exact
failure the NODES plan was written against.

**A schedule can be installed, loaded, and never have started at all.** macOS
scheduled jobs are USER jobs: they do not run until somebody logs in. With
FileVault on and no automatic login, a 3am power blip leaves the Mini at a login
screen with everything stopped and nothing reporting it — `launchctl list` shows
nothing wrong because nothing is loaded to be wrong. So `doctor:node` has a
sixth section that asks a different question from the schedules one: **have this
machine's roles been confirmed since it last restarted?** `npm run node:verify`
probes every owned schedule and records what it SAW, role by role — plus the
roles it skipped and why; `doctor:node` reads that back. **The verdict is graded
against what the machine OWNS, never against the record**, or a record covering
three roles on a Mini owning six reads as "all owned roles came back": an owned
role with no schedule to check is named on the verdict line rather than dropped
from the count, an owned role missing from the record is CANNOT TELL, and a
machine this system cannot identify gets no pass at all.
The thing compared is the machine's boot identity
(`sysctl -n kern.boottime`), not a date somebody maintains, so a restart puts
the answer back to CANNOT TELL on its own. The record carries observations and
never a verdict — a pass a script could write by reaching its own last line is
the failure the section exists against. Two commands because `doctor:node`
writes nothing, which is what makes it safe on a machine that is on fire.
The cross-machine half ("confirm from another machine") is the heartbeat below,
deliberately not rebuilt here.

### A job that stops firing has to say so

`doctor:node` answers "is this machine set up?", and a schedule can be
installed, loaded and completely dead. Two different things go wrong on a
machine nobody is looking at, and only one of them used to make a noise:

```
npm run heartbeat                        the roll call — when did each job last succeed?
npm run heartbeat -- --check             the same, and post to the bus if one has gone quiet
npm run heartbeat -- --beat --role X     record a successful run (jobs call this; you never do)
npm run heartbeat -- --push-owned        carry this machine's local beats onto the shared row
```

A job that **fails** writes a log line and posts to the bus
(`scripts/report_job_failure.mjs`, one post per job per 6h, cleared by the next
success). A job that **never fires** writes nothing at all, and nothing is
indistinguishable from a quiet week — so each job records a *beat* when it
succeeds, and something notices when the beats stop.

**The beats live where both machines can read them**, on a tracker ticket
called **Node roll call** (SC-822 today, in the StarCaster project, the bus project
`spirality.project.json` names as `busProject`) whose description is
rewritten in place — no channel
messages, so no "all is well" ×365. The bus only ever hears about a **miss**.

**And the check runs from the machine that does NOT own the job.** This is the
whole trick, and it is easy to get backwards: a watchdog running only where its
job runs cannot detect that machine being switched off, which is the case it
exists for. `scripts/run_bus_relay.sh` therefore performs the check *before* it
asks whether it owns the relay — the non-owning machine was already waking
every ten minutes and doing nothing at all, and that idle wake is the one
vantage point that survives the owning machine being dead.

Two clocks, on purpose: the local stamp is written on **every** success (free,
offline — it is what `doctor:node` reads to say when each owned job last
actually worked here), and the shared row is pushed **at most once a day**,
which is the resolution the requirement needs and what keeps the ticket quiet.

**That day-resolution row cannot see a job dying on a machine that is awake**,
and on 2026-09-03 the merge lane was dead for sixteen hours while every surface
stayed quiet or said something reassuring — the roll call among them, because a
perfectly healthy job legitimately reads as ~21h stale between pushes. So there
is a second, local alarm reading the precise stamps:

```
npm run heartbeat -- --stale-check           has a job THIS machine owns stopped beating?
npm run heartbeat -- --stale-check --check   the same, and post to the bus once if so
```

It runs on the relay's ten-minute wake, considers only roles this machine owns
(the stamps exist nowhere else), and needs no tracker read — deliberately, so
a tracker outage cannot silence an alarm that never needed it. **The threshold is
per role and derived, six missed runs with a three-hour floor**: 3h for the
relay and for `channel-steward`, 6h for the loops and the pulse, and 6 days for
`librarian-sweep` — which runs daily, so six missed runs really is six days.
(That one is the first role whose SHARED window, 48h, is tighter than its local
one. Not a bug: the two read different surfaces.) One hour was the original
proposal and the measurements killed it — over 14 days of the Mini's real logs the p90
beat-to-beat gap is already 1.0h for two roles, and the loops legitimately sleep
for hours waiting out a stated usage limit. The arithmetic, the measured table
and each incident are in `lib/nodeHeartbeat.js`. It clears itself on the next
beat and says so — and that is the only "good news" it ever posts, because the
message is only sent when an alarm actually went out.

**Six jobs beat today**, and the list has grown twice by the same route — a
stated reason turning out to be a missing runner rather than an impossibility.
`bus-relay` and `pipeline-pulse` from the start; the two loop lanes on
2026-09-02, when their runner joined this repo; the two Pulse pipelines,
`channel-steward` and `librarian-sweep`, on 2026-09-12. (`studio-worker` beat
from 2026-10-05 until Reel Spinner moved to its own app and took it, SC-1152.)
Three still report
**NOT REPORTING with the reason**: `db-refresh` has no schedule on purpose,
`youtube-media` is a service rather than a scheduled pass (no beat, but
`npm run worker-watch` probes its public address on every relay wake and posts
to the bus when production cannot reach it), and `weekly-report` has a runner that could emit but no schedule
installed. Never as healthy, because a system that is part-instrumented must not
read as a green board — and adding a role to `lib/nodeRoles.js` without deciding
either way fails a test.

**The Pulse pair beats from another repo, which is why there is a relay.** Their
runner lives in `pulse`, and it writes only the LOCAL stamp — deliberately, so a
beat needs no Doppler, no tracker token and no network call inside an unattended
pipeline runner. Nothing would then reach the shared row that `npm run heartbeat`
actually reads, so the relay's wake carries it: **push the local stamp of any
role this machine owns whose stamp is newer than its last push**, stated as one
general rule rather than a special case, because a role whose own push could not
reach the tracker is in the same position. The instant pushed is the **stamp's, never
the clock** — that is what makes it safe, and it is the difference between a
watchdog and a thing that silences one. It runs *before* `--check` on the same
wake: the other way round, the first wake would announce two healthy jobs as
quiet and only then push the rows that would have prevented it.

Before this, both were one `pulse-pipelines` row excused as "lives in another
repo". On 2026-09-04 Pulse ran out of Anthropic credit and both jobs were dead
for 33 hours — 127 skipped runs — and nothing said so; it was found by accident
the next day. The time before that was 820 failed runs over twelve days, also
found by accident.

Each machine says who it is in `~/.alphire-node` (one short line:
`macbook-pro` or `mac-mini`). Without that file it falls back to the hostname,
which is a guess — rename the Mac and the guess changes. **A machine whose
name is not recognised does not quietly skip; it refuses out loud**, because
"another machine is doing it" and "nobody is doing it" look identical
otherwise, and only one of them is safe.

### The pipeline's own diagnostics run on a schedule

```
npm run pulse                            read-only: is the pipeline healthy right now?
npm run pulse:publish                    the scheduled pass — publish the report, post what needs somebody
npm run pulse:publish -- --dry-run       say exactly what it would write and send, send nothing
./scripts/install_pipeline_pulse.sh --status    is the hourly schedule installed here, and did it run?
```

`npm run pulse` shipped in phase 1 and then **never ran once on a schedule**,
because nobody created one — for weeks, with two live alarms inside it, while
its own closing line said "if a scheduled run does not print this line, that
absence IS the alert" (task 86bbqz7rg). It runs **hourly on the Mini** now: the
tightest threshold it measures is two hours, so a daily pass would report a
stall a day late, which is a check that looks like it works. The Mini because
check A1 reads the build loop's own log, which exists only where the loops run.

The full report is rewritten in place on a tracker ticket called **Pipeline
pulse** (SC-821 today, StarCaster project, beside *Team chat*), and only **alarms and could-not-tells** reach the bus — once each per
six hours, cleared when they clear. Notices stay on the ticket. That is the
same shape the roll call uses, and for the same reason: a clean report posted
daily is 365 messages a year and gets filtered.

### And a job that runs but ships nothing has to say so too

The heartbeat measures **liveness**. There is a failure it structurally cannot
see, and it is worse, because it writes a full cheerful log:

```
npm run throughput                          is the queue getting shorter?
npm run throughput -- --check               the same, and post to the bus on STALLED or UNKNOWN
npm run throughput -- --check --dry-run     say what it WOULD post, send nothing
```

On 2026-08-31 the build loop fired every hour, exited 0 every time, and did not
move the queue — 52 queued, 1 in review, the oldest rework PR sitting since
Aug 25. Every gate was green and every green was honest. Nothing in the system
asked *is the queue getting shorter?*, so finding it took a morning of reading
logs by hand (task 86bbqrw3p).

It prints tickets closed per day, the backlog at the end of each day, and how
long the oldest rework pull request has sat — and gives one of **four**
verdicts, never two: `MOVING`, `IDLE` (nothing closed because there was nothing
to close — healthy, and it says why), `STALLED`, or `UNKNOWN` when a reading
could not be taken. Exit 0 / 0 / 1 / 2. **"Alive but useless" never renders as
healthy**, and neither does "could not tell".

`--check` posts to the bus on `STALLED` **and on `UNKNOWN`**, once per 6 hours
each, cleared by the next run that is not stalled / that could take a reading —
the same discipline the failure alert uses, so there is no "all is well"
×365. The UNKNOWN half was missing until 2026-09-01 (task 86bbr2jpq) and it
was the quietest hole in the thing: the relay discards this check's exit code
with `|| true`, so a rotated ClickUp token (it read ClickUp then; it reads the
tracker now) left the stall detector permanently dead while every other job on
the board looked fine. A failed read also now
costs the same hourly throttle a successful one does — it used to stamp the
clock only on success, so a rate limit made the check retry every ten minutes
and keep itself broken. `scripts/run_bus_relay.sh` runs it **before**
the ownership check, for the same reason the heartbeat runs there: the machine
that does not own the relay is already awake doing nothing, and that idle wake
is the vantage point that survives the owning machine being dead.

Two numbers in that report answer the same question — the last point of the
backlog curve and "open in total" — so they are computed to agree by
construction. The first live run had them disagreeing by one, because a single
ticket sat in `Live` with no closure date; the curve now defers to the status
and **says how many tickets it had to guess about** rather than adjusting
quietly.

## The pipeline can be paused — ask before you claim or merge

Sometimes Dane needs the deck: something is urgent, and the loop lane — spec,
build, review, merge — is about a day end to end. Until 2026-08-25 the only way
to go fast was to step outside the system entirely, into the one place where
none of the guards apply. That is a missing lane, not a person being careless,
so there is now a switch:

```
npm run pipeline -- status                    is it running? if not, since when, who, and why
npm run pipeline -- check                     the same question for a script: 0 = running, 3 = paused
npm run pipeline -- pause --why "..."         stop new claims, then WAIT for work in flight to finish
npm run pipeline -- resume --operator-asked --why "<his words>"   hand the deck back (Dane's call,
                                              never an agent's). --why is required: quote him,
                                              on ONE line — a record keeps one line per field.
```

**The switch is a tracker ticket, Pipeline pause switch** (SC-921 today), in
the StarCaster project — never another project's same-named one. It is found
by its name, not its id; if none exists, `pause` creates one, and until then
`status` says no pause switch exists, which means running. The ClickUp-era
copy is SC-155, renamed *Pipeline pause switch (ClickUp archive)*, and is not
read.

**Type the `--`.** It is not decoration: without it npm swallows every `--flag`
before the command sees it. Leave it out and `resume --operator-asked` is
refused for missing the very flag you just typed, and `pause --now` waits the
full half hour instead of returning at once.

**`resume` also refuses without `--why`, and it wants his words, not a summary**
(2026-09-01, task 86bbrqa5j). A resume used to record who and when and nothing
else, so the only question worth asking afterwards — on whose word? — could not
be answered from the switch ticket at all. That day the line was paused for a
fast-track; Dane wrote *"I am finished (for now) with the other fast-track
task"*, and nineteen seconds later a different session resumed. That sentence
retires the pause's stated reason; it is not "hand the deck back", and he had
not authorized it. The requirement is the mechanism, not the audit trail: an
agent that must paste his words has to go find them, and that session would
have discovered at that moment that no such sentence existed. If you cannot
find one to paste, that IS the answer — nobody handed the deck back.
`npm run pipeline -- status` now prints the reason on a RUNNING line too, so an
unauthorised resume is visible where everyone already looks.

**Quote him on ONE line.** A switch record keeps one line per field, so a
`--why` that spans lines used to be written whole and read back as its first
line only — a half-sentence shown on the ticket as his words, with nothing to
say a half was dropped — and a second line beginning `by:` overwrote the name
of whoever resumed. `resume` refuses a multi-line `--why` now and says so;
keep every word and join the lines with spaces. It refuses rather than
reflowing for you, because his words are the evidence and a script that
quietly rewrites the evidence is not evidence.

**Every actor asks, not just the loops.** A pause only the loops respected
would not have prevented the collision it was written for — the session that
merged PR #432 was hand-driven and would never have looked. So: **before
claiming a ticket, and before merging anything, run `npm run pipeline -- check`.**
Exit 3 means claim nothing, merge nothing, write nothing to the tracker; say so
once and stop. That is a normal outcome, exactly like `node:owns` saying
another machine owns the job.

**It fails safe.** If the switch cannot be read, it counts as paused. Running
while Dane has the deck collides with whatever he is doing on it; pausing when
he does not costs idle machines and a loud message. Those are not symmetric.

**It drains, it does not kill.** `pause` stops new claims the instant it writes
the flag and then waits for anything already building, because killing a pass
mid-build strands its ticket in `Building` forever — the loops only claim from
`Rework` and `Queued`, and that happened twice in the week the switch was
written. `--now` skips the wait and names exactly what it left running.
`resume` also unsticks anything a dead pass left behind: a stranded build goes
back to `Rework` if a pull request is already open for it and to `Queued` if
nothing was ever built, with a note either way, while a stranded review stays
in `In review` — its build is finished and its PR is open, so only the stale
claim is cleared.

**An agent may pause; only Dane resumes.** Anyone should be able to stop the
line — it is a safety move. Handing the deck back is his, because only the
person standing on it knows whether he is finished. A pause that outlives two
hours announces itself on the bus and keeps saying so hourly, because a pause
nobody remembers looks exactly like a pipeline that has broken.

## Filing a ticket about the pipeline itself — only for a real cost

A tool that inspects itself finds more than it can fix. Measured 2026-09-06,
tickets the pipeline filed **about the pipeline** went from about 6 a day in
mid-August to about 16 a day in early September, and the paying work queued
behind them. Dane parked 31 of them that day; the six that stayed all trace to
a failure that actually happened.

So the gate is not *"is this a real finding?"* — all 31 were. It is **did it
cost anything.**

- **File a pipeline/self-machinery ticket only when a pipeline failure cost
  something observable** — lost work, a dead lane, a silent outage, a wrong
  merge — and name that incident in the description.
- **A theoretical gap noticed while building or reviewing is not a ticket.**
  It goes as one plain line in the parked-backlog doc, *The 31 parked tickets*
  (`https://app.clickup.com/90141423066/docs/2kydhxeu-814` — a ClickUp-era doc
  that has no tracker home yet; it is still the place). A pass with no
  route to that doc says the line in its run report and as a plain comment on
  the ticket it was already working — it does not file it.
- **Every ticket title says in plain words what breaks and who feels it**, so
  the operator can scan a list of seventy. The diagnostic sentence belongs in
  the description. Dane, verbatim: *"your descriptions of tickets is so cryptic
  and full of fanciful turns of phrases that it is difficult for me to
  understand which ones are really important and which ones aren't."*

**Client-facing bugs are unaffected** — file those on sight. **And a missing
product feature that blocked a job is filed as that feature, not patched
around** (Dane, 2026-10-27: *"We do not want to paper over infrastructure"*).
Unblock the job, then ticket the capability whose absence caused it, and prefer
the fix that removes the whole class. `docs/DOCTRINE.md` §6.25. The full rule,
the numbers and the six that stayed: `docs/DOCTRINE.md` §6.24.

## The fast-track lane — "Let's fast track <ticket-id>"

Said at the start of a session, that sentence is a **complete instruction**
(Dane, 2026-08-30): run the human lane end to end, and end the session with a
clean merge. It is the loop's job done by hand, not a way around the loop's
guards — every check below is one the loops also run. Full version, with the
incidents behind each step: `docs/LOOP_ENGINEERING.md`, "The fast-track lane".

1. `npm run pipeline -- check` — exit 3 means stop; say so once.
2. Read the ticket **and its comments**. On a send-back, the review notes ARE
   the job; the description is context.
3. Claim it: `npm run clickup -- claim --task <id>` — it reads the ticket's
   own status, refuses (exit 3) if it is not one a build may take, and guards
   the write on that exact status. **Priority is not a guard** — only status
   is, and only the `--if-status` guard `claim` fills in makes it atomic.
   Leave the priority alone. Two statuses are claimable now, `Rework` and
   `Queued`; a send-back lands in `Rework`, and `queue --claimable` lists them
   in the order they must be drained (all rework first, oldest first).
4. `npm run build-start -- --task <id>` — it asks whether this ticket
   was already started, and it looks at DISKS as well as at pull requests, so
   exit 3 now comes in two flavours and the printed line says which.
   **`CONTINUE`** — work exists here, in one of **three** shapes, and only the
   first is `origin/<branch>`. A **`pr:`** line means the branch is pushed:
   `git worktree add .claude/worktrees/<topic> -b <branch> origin/<branch>`.
   A **`work:`** line ending **`in <folder>`** means that folder is already on
   this disk — `cd` into it; the branch was never pushed, so `origin/<branch>`
   does not exist and that command would fail. A **`work:`** line saying
   **`(no worktree — the branch exists but is not checked out)`** means the
   branch is here with no folder to `cd` into: attach it with
   `git worktree add .claude/worktrees/<topic> <branch>` — **no `-b`** (the
   branch already exists) and **no `origin/`** (it was never pushed). Either
   way, `npm ci`, `npm run build`, `npm run env:local`, and stamp
   `git config branch.<branch>.clickup-task <id>`.
   **`WORK ON ANOTHER MACHINE`** — the half-built worktree is on a disk this
   one cannot reach. Do not branch and do not hand it back to the claim line;
   the command prints the escalation to run. Exit 1 means it could not tell
   from here: stop, do not guess — **but read the `next:` line first.** A disk
   that went quiet clears itself and prints none; a ticket whose `repo:` tag
   does not resolve never clears, and would be claimed and refused on every
   pass forever, so it prints the escalation to run instead. Only exit 0 means
   `npm run thread <topic> <id>`.
5. **On a send-back, merge `origin/main` in BEFORE touching a line.** The fix
   review asked for may already have landed on `main` under another name —
   on 2026-08-30 it had, and reworking first cost a conflict (`docs/DOCTRINE.md`
   §6.7).
6. Build. Every Definition-of-done gate, and break each fix on purpose —
   revert it, watch the named test fail, restore it.
7. `npm run ship`. **You never pause the line in order to merge — but every
   merge still asks the switch** (decision D2, `docs/DOCTRINE.md` §6.17):
   `ship` runs `npm run pipeline -- check` itself and stops, quoting the
   switch, if Dane has the deck. It also states the review gate's context
   before merging (decision D3 — reported, not enforced). No pausing needed:
   merges never collide with the loops, and `pause` exists for taking the
   deck, not for this. `ship` re-runs the gates, pushes, **records the
   PR on its ticket**, waits for CI, merges and tidies; if it stops on a
   conflict, resolve by hand and run it again.
   You do not run `clickup pr-opened` by hand here — `ship` writes that trail
   itself, from the branch's `clickup-task` stamp (an old name kept from the
   ClickUp days; it holds the tracker ticket id, e.g. `SC-12`), which is why
   step 4 stamps it even on an existing branch. Without the trail the review gate answers
   CANNOT TELL and refuses the PR once branch protection is enforcing
   (`docs/LOOP_ENGINEERING.md`, "Who writes the PR trail"). A branch with no
   stamp still ships; it says out loud that nothing was recorded.
8. Ticket to Live with the closing note (gates, live probe, what was
   break-tested); `npm run tidy`; one line on the bus.

**Parking it on Dane mid-lane while his session still drives it?** Add
`--hand-held` to the `ask` (or run `npm run clickup -- hold-by-hand --task <id>`
on a ticket already parked, card or no card). Otherwise the bus relay reads his
next comment there — even a mid-task "Done(?)" — as the answer and puts the
ticket back in `Queued` for a build pass to claim out from under him (2026-10-03,
86bbvr0zf; task 86bccgp8q). `docs/LOOP_ENGINEERING.md`, "Parking a ticket on
Dane while he drives it". **Today neither exists:** the tracker's door has no
`hold-by-hand` command and no `--hand-held` flag (it printed its usage and
exited 2 on SC-1050, 2026-12-15). Until it does, ask Dane to answer in the
session and not on the ticket, and write the ticket yourself: a hand-run
session's notes are not read as his answer. Asking is not enough on its own.
That night the ticket's earlier card told him to reply "created", he typed it
there as well as in the session, and SC-1050 went to `Queued` at 8:48 PM with
nothing for a build pass to build. What kept a pass off it was a
`Waits on: SC-1051` line at the top of its description (`describe` replaces
the whole description, so fetch it first): `queue --claimable --note-holds`
then reads "skipped SC-1050: waits on sc-1051 (still open)".

A ticket in **Rework** is a send-back: step 4 will find its branch, and the
review notes on the ticket ARE the job. A ticket already **In review** with an
open PR is the review half of this lane: skip the claim in step 3 (never drag
it back to `Building`), do steps
4–8 on the existing branch, re-run the gates on the *merged* code yourself, and
close with `--if-status "in review"`. A job another machine owns (`bus-relay`)
exits 0 here having tested nothing — rehearse it on the owning machine.

## One topic, one worktree — a session may hold more than one

A worktree keeps two threads from corrupting each other's files. It does
nothing about the other failure, which is quieter and cost a whole epic on
2026-08-20: **two sessions building the same thing, neither ticket claimed.**

That day a session opened to set up the Mac Mini — ops work, no repo changes,
correctly in the main folder. It drifted into building the ecosystem-map epic,
created two worktrees, and kept working inside them by `cd`-ing from the same
session, so the status line still read `MAIN FOLDER` the whole time. Meanwhile
a *different* session was building the same epic. They collided: the other one
pushed a commit onto this one's branch, merged its PR, and closed its ticket,
all discovered afterwards. Neither had any way to see the other.

Until 2026-09-01 the rule drawn from that day was **one topic per session**,
with a hard stop at the first commit and a hand-off to a new window. **Dane
lifted that** (2026-09-01, verbatim: *"I want to override the restriction on
working on two projects with cc-starcaster"*). It lifts cleanly because
holding two topics is not what collided that day — *neither ticket was ever
moved to `Building`* is the whole of it. Rules 3 and 4 below are what would
have broken the chain, and lifting the other two makes them load-bearing:
they are now **mandatory, not advisory**.

Four rules, in the order they matter:

1. **The agent names every thread it is holding, and names a new one the
   moment it opens.** Every session states its topic in its first substantive
   reply. When a request does not belong to any topic in hand, the agent says
   so plainly — *"Second thread: this session is holding X, you are opening
   Y"* — and then gets on with it. It no longer stops. What it must never do
   is let a second topic in silently: the operator's status line names one
   folder, so the session's own words are the only place two topics are
   visible at all. He should never be the one to notice first.

2. **One topic, one folder — always, and this one did not lift.** Each topic
   gets its own worktree, and the session works in it by absolute path. Two
   topics never share a working tree: one folder is one HEAD and one index, so
   a branch switch rewrites the other topic's files and `git add <file>`
   stages the other topic's edits into your commit (landmine 5). A session may
   drive several folders; a folder may not carry several topics.

3. **Claim the ticket before building — hand-built work included.** The
   ticket's status in the tracker is the only surface where two sessions can see each other, and the
   atomic claim (`npm run clickup -- claim`, which fills in `--if-status` from
   the ticket itself) exists exactly for this. Hand-building is not an
   exemption; on 2026-08-20 two sessions built the same epic because neither
   ticket was ever moved to `Building`. **A ticket another session already
   holds is not available to this one** — that is the 8/20 failure exactly,
   and no amount of folder separation catches it.

4. **Before starting on an epic, run `npm run map` and read the queue.** Ten
   seconds. It catches the case where somebody else is already on it. With
   several sessions live on one machine — there were seven on 2026-09-01 —
   this is the only cheap check that sees them.

Rules 1 and 2 are the agent's job and cost the operator nothing. Rules 3 and 4
are what the whole arrangement now rests on: the old rule bought its safety by
keeping each session small enough to see, and that margin is spent.

## One worktree per thread

Two sessions in one folder share a single working tree and a single HEAD: a
branch switch in session A rewrites session B's files, and each one's
uncommitted edits ride along in the other's commits. The symptom is
"unrelated" modified files you never touched.

Give every thread its own worktree — a separate folder with its own branch,
sharing the same repo history. **Use the command, not the raw git:**

```
npm run thread <topic> <ticket-id>        # tidy first, branch off CURRENT origin/main, npm ci, build
npm run ship               # catch up, verify, push, PR, wait for CI, merge, tidy
npm run map                # what exists, what is shipped, what is still live work
npm run tidy               # delete shipped branches, remove finished worktrees
```

**A thread exists only while its ticket is open** (Charter Q1,
2026-08-18; the ticket was a ClickUp task then and is a tracker ticket now).
The ticket id is required, not optional — `npm run thread` stamps
it onto the branch (`git config branch.<topic>.clickup-task <id>`, the same
`branch.<name>.*` namespace git/VS Code already use for per-branch metadata)
and refuses to create a thread for a task that is not confirmed open. `npm
run tidy` reads the stamp back and cleans up a thread whose task has since
closed — branch deleted, worktree removed, logged to `tidy-restore.log` —
**even if its commits never shipped**, which the older shipped-only check
could never reach (an abandoned thread's commits are legitimately "active" by
`git cherry`, and would otherwise sit there forever). A branch whose ticket
status can't be determined (network, auth, rate limit) is never treated as
closed — only a clean, confirmed read authorizes a delete.

`npm run ship` is the other end of `thread`: the nine hand-run steps between
"the work is done" and "it is live", in order, with the state checked between
each one. Run it again if `main` moves while it runs — it picks up where it
got to. `--dry-run` says what it would do; `--no-merge` stops before merging.

**It commits nothing of its own any more, and stops if its checks leave files
behind** (SC-1045, 2026-12-15). It used to commit whatever was lying in the
folder after the checks as "Re-pin asset hashes from a clean build" — a step
from when pins were committed. That day it swept `data/blog_posts.json`, an
empty file a test creates, onto `main` inside #1215, after it had been removed
from two pull requests by hand. Now it names the files and pushes nothing:
commit what belongs in the change, remove what does not, run it again.

**It never force-pushes.** It catches up by merging `origin/main` in rather
than rebasing, so the branch only ever gains commits and an ordinary push
always works. That is deliberate: a force-push inside a script is invisible to
the operator's `Bash(git push --force*)` deny rule, and a convenience command
does not get to route around a standing decision (`docs/DOCTRINE.md` §6.6).
Squash-merge discards the merge commits anyway, so it costs nothing.
`scripts/builder/shipThread.test.js` fails if a future edit reintroduces one.

**Four merges in `main` are named after housekeeping, not their work** —
`ship` used to title the PR from `git log -1`, which by then was often its own
asset-pin commit, and a squash-merge makes that title permanent. Fixed
(`scripts/builder/pullRequestCommit.js`); the four that already landed are
listed with their real subjects in `docs/MISLABELED_MERGES.md`. They are not
being renamed, because that means force-pushing shared history.
**That fix only skips commits `ship` itself wrote.** The PR was named after the
newest *hand-authored* commit, so if shipping turned up an unrelated fix you had
to commit it BEFORE the feature (or fold it in) — otherwise the chore took the
name, which is exactly how #304 landed titled after a `.gitattributes` line.

**Since 2026-09-01 (task 86bbqwupk) that is only the fallback.** `ship` reads the
branch's `clickup-task` stamp and titles the PR with the **ticket's name,
verbatim** (read from the tracker) — because Dane pairs the tracker's Live
tickets against the deploy list by name, and two freehand names for one piece of work do not pair up (two of
the ten most recently merged PRs did not match their ticket; #481 was one word
off, which reads as a match until you look twice). An unstamped branch, an
unreachable tracker or an empty name all fall back to the commit subject and
**say out loud that they did, and why** — a silent fallback is how the rule gets
lost again. Nothing here stops a ship. `npm run clickup -- task-name --task <id>`
prints a task's name on its own if you need it by hand.

**The `?v=` asset pins cannot conflict any more, because they are not in git**
(2026-08-24, task 86bbkh288). They used to live inside committed HTML, which
made any two branches touching styling collide there — most of the conflict
traffic on 2026-08-11 — and needed a local merge driver GitHub could not run,
which made clean branches read as `CONFLICTING` and stalled eight approved
merges on 2026-08-24. Now every pinned file is generated and gitignored, the
driver is gone, and a pin conflict is structurally impossible. If a `?v=`
value ever shows up in `git diff` again, something has re-committed a
generated file — `check_conventions` blocks exactly that.

`npm run thread` exists because each hand-rolled step had already cost time:
branching off a stale local `main` (forces a rebase later, which is where the
asset-stamp conflicts come from), skipping `npm ci`, and never cleaning up —
41 local branches and 10 worktrees accumulated in six weeks. The equivalent
by hand, if you ever need it:

```
git worktree add .claude/worktrees/<topic> -b <topic> origin/main
cd .claude/worktrees/<topic> && npm ci && npm run build
```

Order matters in that second line: creating the worktree fires `post-checkout`,
which cannot build before `npm ci` has run — so build afterwards or the folder
keeps whatever the failed build left behind. It is the **full** `npm run build`,
not `build:assets`: the shorter one skips `public/app-shell.html`, which IS the
admin app, and `lib/builder/template.js`, which the server-side tests require.
A folder missing those passes review and then serves a 404 to a browser — on
2026-08-15 that read as `check:panels` being broken and cost an hour twice.

Cleanup is automatic now and should never need thinking about: GitHub deletes
each branch as its PR merges, `post-merge` deletes the local copy once its work
is live, and `npm run thread` tidies before it starts. `npm run tidy` never
touches uncommitted work, a locked worktree, the folder you are in, or a branch
with unshipped commits; deletions are logged with restore commands in
`.git/tidy-restore.log`.

**Squash-merging is why `git branch -d` is useless here.** It rewrites the
commit, so `-d` calls shipped work "not fully merged" and refuses. `git cherry`
(patch equivalence) is the only correct test — that is what `map` and `tidy`
both use, from one shared module so they can never disagree.

`git worktree list` shows every active thread; `git worktree remove
.claude/worktrees/<topic>` cleans one up. Caveat: `.git/hooks` is **shared**
across worktrees, so `npm install` in one reinstalls hooks for all of them.

**`npm run reconcile`** (Charter Q2, 2026-08-18) catches the drift the tools
above can't see on their own: a StarCaster ticket left in-flight after its PR
already merged (moves it to Live), and a branch stamped with a task
(`npm run thread`) that has since closed but is still on the Mac (flags it to
the bus — `npm run tidy`'s own closed-task cleanup should have caught it).
Dry-run by default (`npm run reconcile`); `-- --live` performs the repairs by
hand, and `-- --check` is the SCHEDULED shape — the same writes, plus the two
disciplines a background pass owes (2026-09-02, task 86bbtqytq): it asks the
pipeline switch before it reads anything and stands down if Dane has the deck,
and its bus flags carry a 6h window that CLEARS when the contradiction
resolves. That window used to be permanent, which made a drift posted once
never speakable again — an alarm that fires only the first time.
**Scheduled since 2026-09-02** (task 86bbtnk3k): `npm run repair` runs it —
with the loop's dropped-claim backstop before it and a DRY stranded-ticket
sweep after it — on the relay's ten-minute idle wake, throttled to one fresh
reading per half hour. Findings reach the bus once per 6h; unmarked stranded
work is reported with the apply command, never moved unattended, because the
pass marker is the only machine-readable difference between a dead loop claim
and a hand session mid-build.

**Dev servers collide on port 3001, and `pkill` is a shared-resource action.**
Every worktree's `npm run dev` wants the same port, so the first one started
owns it and the others silently fail — which means a browser check can be
driven against ANOTHER thread's code and reported as yours. On 2026-08-16 that
produced a page that appeared to 404, and a fix was nearly written for a bug
that did not exist; the same session had already killed a teammate's server
with `pkill -f "node server.js"`, which matches every worktree at once.
Start this folder's own server on its own port and point the harness at it:

```
PORT=3057 node server.js
UI_HARNESS_BASE_URL=http://localhost:3057 npm run check:panels
```

`scripts/ui/app-driver.mjs` now refuses to run when the app on the target port
is serving a different build than the checkout, and names the fix. Trust that
message: it is almost always another worktree, not your code.

Run the real `npm ci` — **never symlink `node_modules` to another checkout**
to save the ~270MB. Builds are supposed to be a function of the source, and a
symlink leaks the folder's layout into the bundle bytes (landmine 8).
`--preserve-symlinks` now absorbs it and `npm run check:build-paths` catches
what slips through, but a real install is still the setup everything else
assumes.

## Definition of done

Before reporting a task complete, run and state the results of:

1. `npm run typecheck`
2. Affected tests — `npm run test:builder-ui` (React/builder-client) and/or
   `npm run test:builder` (server-side builder libs)
3. The rebuild command for every generated artifact your change affects
4. `node scripts/check_conventions.cjs` (also runs at pre-commit;
   `SKIP_CONVENTIONS=1` bypasses — if you bypass, say so and why)
5. `npm run check:builder-notes` if you touched a module's empty state or any
   text a module renders — it blocks in CI and pre-commit, but run it directly
   when you are working on one, because the failure it catches ships to a
   client's public site (landmine 16).
6. `npm run check:syntax` if you touched `public/js/`, `public/shared/`,
   `scripts/` or `lib/` — a parse gate over every hand-written
   `.js`/`.mjs`/`.cjs` in those trees (also runs at pre-commit and gates CI).
   Run it after resolving ANY merge conflict by keeping both sides.
7. **`npm run check:panels` if you touched ANY settings panel or its CSS**,
   and it is not optional because CI cannot run it — CI has no browser, so
   this check only ever runs if a person runs it. A staggered panel reached
   the operator on 2026-08-12 and again on 2026-08-13; both times the code
   was reviewed, the rule was read, and nobody ran the check.

   **A green run is only evidence if the fixture exercises your panel.**
   `check_panels` measures what it can see: seed real content for your
   module in `scripts/ui/seed_fixture.mjs`, then **break the layout on
   purpose and watch it fail** before you believe the pass. An item manager
   that declares `data-lattice-pairs` and renders no fields now fails
   outright rather than passing silently, which is the specific hole that
   let both of those panels through.

8. **`npm run check:render` if you changed what a module RENDERS** — its
   markup, its animation, or the CSS behind either. It drives a real browser
   over `builder-preview.html` and needs **no database, no login and no
   fixture**, so it costs about 30 seconds:

   ```
   PORT=3058 node server.js
   UI_HARNESS_BASE_URL=http://localhost:3058 npm run check:render
   ```

   New rendering behaviour means a contract in
   `scripts/ui/render-contracts.mjs` — and **break it on purpose and watch it
   fail before believing the pass.** That step is not ceremony: it has caught
   two assertions that could not fail, including one where the check was
   comparing a setting to itself.

9. **`npm run check:shots` on every task, not only the visual-looking ones.**
   It builds `main`'s code and this branch's code, photographs six pages
   through both, and files every pair that differs on the ticket — so a change
   to what a page renders reaches the operator as pictures rather than as a
   branch to check out (charter Q5). **Today the filing half does not work:**
   it posts its comment on the tracker ticket, then calls the door's `attach`
   command, which the tracker's door does not have, so it exits 2 ("nothing
   was filed") with the pictures left on disk in its run folder. Its own
   messages still call that "ClickUp refusing the upload". Read the 2 as the
   camera's, not your change's. Deciding for yourself that a
   change "is not visual" is the failure it exists to prevent, and it costs
   about ten seconds to say so and stop when no watched file changed.

   ```
   PORT=3058 node server.js
   UI_HARNESS_BASE_URL=http://localhost:3058 npm run check:shots -- --task <ticket-id>
   ```

   Its comparison is exact — one differing pixel counts — which is only
   affordable because it proves its own instrument before trusting a reading.
   If that control ever fails, fix the scene, never the comparison.
   `docs/VISUAL_REVIEW.md`.

**Read the exit code, not the log.** Every browser gate above answers with one
of three verdicts (`scripts/ui/harness-exit.mjs`, `docs/DOCTRINE.md` §5.33):
**0** ran and passed, **1** ran and found a defect in your change, **2** could
not take a reading at all. A **2** is not a failure of your work and not a
pass — it means the instrument was blind (no fixture project, a stale build,
another worktree owning the port, a throttled server, a missing variant), so
fix that and run it again. Until 2026-09-03 eight of these paths printed a
perfect explanation and exited 0 or 1; `check:screens` with no fixture project
printed "9 screen-width combination(s) checked, 0 skipped, 0 failing" — which
is exactly what a clean sweep prints — and exited 0.

**A 1 always outranks a 2**, so a gate that reports 2 really did find nothing
wrong; it just could not see. The one exception is `check:shots`, which never
judges your change at all — it only photographs it — so it answers **0 or 2 and
never 1**. When it stops, the camera broke, not your code.

`npm run check:css` is deliberately absent from this list: CI runs it on
every pull request, so it is the one visual gate nobody has to remember.
What it and `check:render` do **and do not** cover is `docs/DOCTRINE.md`
§5.14 — read that before treating a green run as proof a page looks right.
Neither of them can tell a bounce from a wobble.

10. **Say where you looked at it.** Not a command — a sentence naming the
   screen you opened and what you saw. Every gate above can pass on a change
   that is visibly broken: nothing here tests CSS, and the panel bugs of
   2026-08-12, 08-13 and 08-16 all reached the operator green. The local app
   is the only place that catches them, and it is now trustworthy — real
   pages, real assets, and `npm run doctor` to prove the folder is sound.

   ```
   npm run doctor        # is this folder actually able to run?
   npm run dev           # http://localhost:3001
   ```

   Two worktrees cannot share port 3001; give this one its own
   (`PORT=3057 node server.js`) or you will check another thread's code and
   report it as yours.

"It should work" is not done. Passing commands are done — and for anything
with a visible surface, so is having looked at it.

## Session-close capture (binding)

Before the window closes, get the keepers onto the shared record, unprompted:
decisions to the party line (the bus: the tracker ticket *Team chat*, SC-820,
in the StarCaster project), artifacts and findings to the
docs of the repo that owns them, canon changes to the vault's
`doctrine/_proposals/`. A standing instruction Dane gives verbatim is always a
keeper. If the destination is somewhere CC-starcaster cannot write — vault
doctrine, another repo's docs — hand it to the agent that can, on the wire, in
this session. Noticing is not capturing. (Vault `doctrine/OPERATIONS.md`,
Session-close capture; ratified 2026-08-14.)

## Naming: UI term vs code/DB term

| UI | Code / DB |
|---|---|
| Builder | `develop`, `develop_*` tables, `/api/builder/*` + `/api/develop/*` |
| Messaging: Topics | `topics` |
| Ask Roger (dev agent) | `devAgent` |
| StarCaster | package `starcaster` |

## API conventions

- Response envelope: `{ ok: true, data }` / `{ ok: false, error: { message, code? } }`
- Session cookie `app_session`; active project via `x-project-id` header
- Tenant-scoped tables carry `project_id`; scope every query
  (`lib/projectScope.js`) — uniqueness is per-project, not global

## How to work with Dane

StarCaster is built by the loop [Spirality](https://github.com/mentor24-maker/spirality)
defines (`docs/LOOP_ENGINEERING.md`), and these rules are Spirality's, learned
the hard way:

- **Plain language, always.** Explain a technical term the first time it
  matters.
- **Coach in the moment, kindly.** When Dane is about to do something risky,
  say so in one sentence and offer the safer step.
- **Agent sessions run the commands, not Dane.** Hand something to him only
  for a **real secret value**, a **billing screen**, a **browser login**, or
  a **decision that is genuinely his**, and say which.
- **An agent session is never a "person".**
- **Housekeeping is silent.**
- **Show, don't just tell.** Paste what matters; test steps are a link or an
  exact command plus what he should see.
- **Times in Mountain time**, never UTC.
- **Name tickets by their exact title.**
- **"Done" means verified.**

## Where the work is tracked

Every piece of work on this repository is a ticket in the **StarCaster** project
of **the tracker**, the ticket system that runs on the Mini
(`http://mac-mini.local:4180`, ids like `SC-12`). Work for another project
goes in that project's queue, and a change to the loop itself (the ticket door,
the lane runner, the loop skills) is Spirality work, filed in Spirality's
project; never mixed.

- Every ticket touch goes through `npm run clickup -- <command>`. The name
  stayed: it talks to whichever tracker `spirality.project.json` names, and
  Doppler (project `starcaster`) supplies the token. Off the Mini, put
  `TRACKER_API_URL=http://mac-mini.local:4180` in front of it. Never the
  claude.ai connector. A session started by hand signs in as `hand-run`,
  never as Dane.
- A pull request's title is the ticket's name, byte for byte, and its body
  carries the ticket link (`pr-opened` prints the exact line it accepts).
  `npm run verify` is the definition of done. It runs `npm run typecheck && npm run test:builder-ui && npm run build && npm run test:builder && npm run test:hooks && npm run check:syntax && node scripts/check_conventions.cjs && npm run check:ui && npm run check:alphire-ux && npm run check:models && npm run check:paths && npm run check:ai-door && npm run check:ai-metering && npm run check:missing-table && npm run check:innerhtml && npm run check:safe-fetch`, the same thing CI's `verify` check runs on every
  pull request.
- Two statuses are Dane's: `Needs your input` and `Ready to launch`. Only
  `ask` may set them, and no loop takes a ticket back out of them.

## Loop rules

1. **`main` never changes unchecked.** Branches, pull requests, a green
   `verify` check, Dane's word. A hook refuses edits on `main`
   (`scripts/hooks/block_edits_on_main.cjs`).
2. **Secret keys never reach the repository or a log.** This repository is public.
3. **Every write to the tracker is read back.**
4. **A step that fails says so.** Never a success line over a failed write.
5. **One topic, one folder.** A separate git worktree per thread.

**StarCaster carries no copy of the loop** (SC-870, 2026-11-26). The lanes,
their runner, the loop skills and the ticket door all run from Spirality's
own folder, at the release the tracker names for StarCaster (since SC-905,
2026-11-25). StarCaster's own scripts that need a Spirality file (the review
gate, the pulse, the bus tools) find it through `lib/spirality.cjs`: the
release folder StarCaster's lanes ran last on this machine, or `SPIRALITY_DIR`
(GitHub's checks download Spirality at the release named in
`.spirality-release`), or `~/WebApps/spirality`, and otherwise stop and say
so. `npm run clickup` and `npm run doctor` go through `scripts/spirality.mjs`,
which runs Spirality's door with `SPIRALITY_PROJECT` naming this checkout;
`npm run spirality:where` prints which folder it found and why. When the lanes
move to a newer release, `npm run spirality:pin` (on the relay's wake) says so
on the bus until `.spirality-release` is changed to match.
