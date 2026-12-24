# Removing Reel Spinner from StarCaster

**Result: nothing was left behind.** All 211 files that were meant to move are in Reel Spinner (208 found by name, 3 replaced by something that does the same job), and the four changes Dane decided not to bring across are listed below as decisions, not gaps.

Ticket SC-1152 (slice 1 of 3). Written 2026-12-23 against StarCaster `main` at `aa48c6c6` and Reel Spinner `main` at `544fb1e` (`~/WebApps/reel-spinner`).

## What was checked, and how

`docs/REEL_SPINNER_SPLIT.md` (the list the move worked from, now deleted; git history keeps it) had **204 `move`** and **7 `copy`** rows, 211 in all. Each row's path was looked up in Reel Spinner's folder, and where the path was not there, in the "From StarCaster" column of Reel Spinner's `docs/MOVED_FROM_STARCASTER.md`, which records renames.

**What this check proves and what it does not.** It proves a file with that name (or its recorded new name) exists in Reel Spinner. It does not compare what is inside the files. Reel Spinner's own record says how each file came across ("copied", "written new", and so on), and that record is the evidence for the contents; this check did not re-read it.

| Result | Rows |
|---|---|
| Found at the same path | 206 |
| Found under a new name, recorded in `MOVED_FROM_STARCASTER.md` | 2 |
| Not found by name | 3 |
| Could not be checked | 0 |
| **Total** | **211** |

### Found under a new name (2)

- `docs/STUDIO.md` is `docs/WORKER.md` in Reel Spinner.
- `scripts/install_studio_worker.sh` is `scripts/install_worker.sh` in Reel Spinner.

### Not found by name (3), each explained

| StarCaster file | What it did | Why it is not a gap |
|---|---|---|
| `scripts/builder/studioWorkerInstaller.test.js` | Tested the worker's installer script. | Reel Spinner's row for `install_worker.sh` says its test, `test/workerInstallers.test.js`, is "adapted from" this file, and that file exists. Renamed, not lost. |
| `lib/diskSpaceTicket.js` | Wrote the "Mac Mini disk space" ticket and posted an alarm when the Mini could not free space. | Reel Spinner's `scripts/disk_keeper.mjs` says outright that this part "does not come across": telling Dane is the `disk-floor` application check, `scripts/checks/disk_floor.mjs`, which exists there. |
| `scripts/builder/diskSpaceTicket.test.js` | Tested the file above. | Goes with it. |

(`lib/driveSigninTicket.js` was the same kind of leftover. It was not on the move list because it was listed as one that stays in StarCaster, but the job that wrote its ticket left with Reel Spinner, whose `drive-signin` check, `scripts/checks/drive_signin.mjs`, replaces it.)

## Features that did not move, decided by Dane on Dec 17

Four changes made in StarCaster while the move was under way were checked and deliberately not brought across (Reel Spinner's `docs/MOVED_FROM_STARCASTER.md`, "StarCaster commits checked and not brought across", and its `docs/SWITCH_OVER.md`, step 1 again). They are decisions, not gaps:

1. `routes/studioAiPause.js`, commit `5d655c7f`: only StarCaster's owners and admins may change the AI pause and the daily limit. Everyone who can sign in to Reel Spinner is added by Dane.
2. `lib/rateLimiter.js`, commits `5e38c6c6` and `e7dfff52`: limits for StarCaster's news module and YouTube key check, which never moved.
3. `routes/index.js`, commits `6c2fde87` and `5e38c6c6`: adds and removes StarCaster's own routes.
4. `server.js`, commits `28d4d8dd` and `d73c5828`: StarCaster's saved redirects and test output.

No feature that never moved and was not one of these was found.

## Integration points that stay

- **The Reel Spinner link in the admin menu**, `src/layout.html` line 214, pointing at `https://reelspinner.alphire.agency`.
- **Sign-ins Reel Spinner still borrows from StarCaster:** its Google Cloud client, its Google Drive folders and its YouTube sign-in. Reel Spinner's `docs/SWITCH_OVER.md` says "the same Drive folders, Google sign-in and YouTube sign-in as StarCaster's", and lists "Reel Spinner's own Google Cloud client and its own Drive folder" as work still to do. Until that is done, changing StarCaster's Google client or Drive folder affects Reel Spinner.
- **The "Reel Spinner reads this" switch on Assets › Context.** It stays until SC-1153 removes it.

## Removed by this ticket

- `docs/STUDIO.md` and `docs/REEL_SPINNER_SPLIT.md`.
- `lib/reelSpinnerInput.js`, **renamed** to `lib/bookingInput.js` (booking is its only user). The name `lib/storeInput.js` suggested in the ticket was already taken by a different StarCaster file, so it could not be used.
- `lib/diskSpaceTicket.js`, its test, and `lib/driveSigninTicket.js`.
- The empty list of model files in `lib/nodeProvision.js` and everything that existed only to read it (`studioModelsDir`, `modelPath`, `modelsForNode`, `checkModelFile`), its tests, and the MODELS section of `scripts/doctor_node.mjs`. On a machine that owned no model, that section only printed one "owns no job that reads a model file" note and never passed or failed anything.
- The `/api/studio` entry in `lib/projectAdminApiAuth.js`, and the test that checked it. StarCaster serves nothing at `/api/studio` any more. The test that checks a site admin is refused on `/api/tasks` and `/api/platform-screenshots`, which StarCaster still serves, was kept and renamed `scripts/builder/siteAdminKeepOut.test.js`.
- Wording in `CLAUDE.md` (the count of jobs that report a heartbeat, six now), `docs/NODE_PROVISIONING.md` (the whisper tool and model, and the Mac Mini disk keeper section, whose scripts no longer exist here) and `docs/runbook-supabase-capacity.md`.

- `scripts/provision_node.sh`: its "model files" section, which called the removed model-list functions (found in review: the dry run crashed there). A new test runs the dry run against the real inventory.

## Left in place on purpose

- One comment in `lib/nodeHeartbeat.js` (`renderFailurePost`) uses Reel Spinner scoring as an example of a stopped job. It is wording about a generic feature, not a dependency, so it stays.

## Two things to close or change by hand

- **The ticket "Mac Mini disk space" (SC-1016) is still in Live.** Its name stays in the list of standing tickets in `lib/loopNoticeboards.js` as a plain string, so the throughput count does not read it as shipped work. Dane can close it, and the line comes out after that.
- **"Google Drive sign-in needed on the MacBook" has no ticket by that name in the tracker.** Its name was dropped from the same list. If a ticket by that name turns up, the line goes back.

## Deliberately left for the other two slices

- SC-1153: the "Reel Spinner reads this" switch on Assets › Context (`lib/contextUses.js`, `components/context/`, `src/css/_context-manager.css`).
- SC-1154: Reel Spinner's old tables in StarCaster's database, every `docs/SQL` file about them, and `lib/aiUsage.js`.
- Left alone on purpose: the work log (`docs/work-log/`, `docs/WORK-LOG.md`) and `docs/DOCTRINE.md`, which are history; StarCaster's own video features (Assets video, Builder video backgrounds, Acquire's YouTube videos, YouTube Outreach); `lib/aiFeatureGroups.js`, `package.json` and `scripts/ui/seed_fixture.mjs`.
