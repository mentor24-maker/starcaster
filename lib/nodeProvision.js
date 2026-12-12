'use strict';

/**
 * What a node IS — the whole inventory, in one place.
 *
 * WHY THIS EXISTS (NODES Slice D, principle P2)
 * Standing a machine up used to be a seven-page document with about thirty
 * hand steps (ClickUp doc 2kydhxeu-754). A document with thirty steps is a
 * document whose thirtieth step gets skipped, and several of these steps fail
 * SILENTLY when skipped — a missing container runtime does not announce
 * itself, it just makes the visual gates unrunnable a week later.
 *
 * So the steps stopped being prose and became this table. Two things read it
 * and nothing else may hardcode a copy:
 *
 *   scripts/provision_node.sh   does the FIXING   (check → fix → re-check)
 *   scripts/doctor_node.mjs     does the CHECKING (`npm run doctor:node`)
 *
 * ONE INVENTORY, ON PURPOSE. The same reasoning put the role registry in
 * lib/nodeRoles.js: a provisioner and a verifier that each carry their own
 * idea of what "provisioned" means will disagree, and the disagreement will
 * be a green check on a machine that does not work. The verifier must be
 * able to fail something the provisioner just "fixed".
 *
 * THE RULE EVERY ENTRY OBEYS
 * A check that could not run reports CANNOT TELL, never a pass
 * (docs/DOCTRINE.md §3.11). That is why `blocked` and `secret` are fields
 * here rather than special cases in the two callers — a step nobody can
 * automate is a first-class state of this table, not an omission.
 *
 * NO MACHINE IS NAMED HERE. Every path is derived at call time (NODES P1);
 * `scripts/check_machine_paths.cjs` fails the commit if one creeps in.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const taskRepo = require('../scripts/builder/taskRepo.js');
const nodeRoles = require('./nodeRoles.js');

/** This repo's root, derived — not the worktree's, when one is in play. */
const REPO_ROOT = path.resolve(__dirname, '..');

// --- the pinned Node version ------------------------------------------------

/**
 * The Node version every node runs.
 *
 * Pinned because the two machines had already drifted apart without anyone
 * choosing to: the MacBook is on 22.22.0 via nvm and the Mac Mini on 22.23.2
 * via brew, purely because brew installed whatever was newest on the day
 * (found 2026-08-22, recorded on this ticket). Version drift between nodes is
 * precisely the class of thing NODES exists to stop, and "whatever brew last
 * installed" is not a decision anybody made.
 *
 * The pin lives in `.nvmrc` rather than here so `nvm use` in the checkout
 * picks it up with no argument. This function is the reader, and a missing or
 * unreadable file answers null — which the callers report as CANNOT TELL, not
 * as a pass.
 */
function pinnedNodeVersion(root = REPO_ROOT) {
  try {
    const raw = fs.readFileSync(path.join(root, '.nvmrc'), 'utf8').trim();
    return /^v?\d+\.\d+\.\d+$/.test(raw) ? raw.replace(/^v/, '') : null;
  } catch (_) {
    return null;
  }
}

// --- the toolchain ----------------------------------------------------------

/**
 * Every command a node needs on its PATH.
 *
 * `brew` is the fix for most of them, which is why most of them are safe for
 * an unattended pass to install. The two that are not — Homebrew itself and
 * the Claude CLI — install by piping a URL into a shell, and that is a
 * decision with a person's name on it, so they are `secret: false` but
 * `manual: true`: prompted, never run.
 *
 * `versionArgs` is separate from `command` because several of these answer
 * `--version` on stderr, or not at all.
 */
const REQUIRED_TOOLS = [
  {
    id: 'homebrew',
    command: 'brew',
    versionArgs: ['--version'],
    manual: true,
    why: 'Everything else on this list is installed with it.',
    fixHint: 'Install Homebrew from https://brew.sh (it pipes a script into bash — your call, not an agent\'s).',
  },
  {
    id: 'git',
    command: 'git',
    versionArgs: ['--version'],
    brew: 'git',
    why: 'Every repo on the machine.',
  },
  {
    id: 'node',
    command: 'node',
    versionArgs: ['--version'],
    pinned: true,
    manual: true,
    why: 'The runtime for the app, the build and every loop script. Pinned so two nodes cannot drift apart.',
    fixHint: 'nvm install   (from inside the checkout — it reads .nvmrc)',
  },
  {
    id: 'npm',
    command: 'npm',
    versionArgs: ['--version'],
    manual: true,
    why: 'Ships with Node; a missing npm means the Node install is broken, not that npm needs installing.',
    fixHint: 'Reinstall Node — npm comes with it.',
  },
  {
    id: 'gh',
    command: 'gh',
    versionArgs: ['--version'],
    brew: 'gh',
    why: 'Pull requests, CI status and the git credentials for pushing.',
  },
  {
    id: 'doppler',
    command: 'doppler',
    versionArgs: ['--version'],
    brew: 'dopplerhq/cli/doppler',
    why: 'Every secret this repo reads comes through it; no script here holds one directly.',
  },
  {
    id: 'supabase',
    command: 'supabase',
    versionArgs: ['--version'],
    brew: 'supabase/tap/supabase',
    why: 'Starts and stops the local database the visual gates need.',
  },
  {
    id: 'jq',
    command: 'jq',
    versionArgs: ['--version'],
    brew: 'jq',
    why: 'Used by the shell scripts that read JSON.',
  },
  {
    id: 'ffmpeg',
    command: 'ffprobe',
    versionArgs: ['-version'],
    brew: 'ffmpeg',
    why: 'The Studio reads what a video file is with it, and the node suite that gates every ship goes red without it.',
  },
  {
    // Speech-to-text, on the machine (Dane's choice, 2026-10-05: free, and the
    // audio never leaves the house). Homebrew renamed the formula to
    // `whisper.cpp`; the old name still resolves, the new one is what it is.
    // The model it reads is not a tool — it is REQUIRED_MODELS below.
    id: 'whisper-cpp',
    command: 'whisper-cli',
    versionArgs: ['--version'],
    brew: 'whisper.cpp',
    why: 'Turns what was said in a Studio recording into text, with word timings, without the audio leaving this machine.',
  },
  {
    // Reads the Apple Photos library by album (Media intake · 3 of 5, ticket
    // 86bcfgyy6). Not in Homebrew — it is a Python tool, installed with pipx —
    // so it is `manual`: the provisioner prints the command rather than
    // guessing at a Python setup. `role` scopes it to the machine that owns
    // media-intake; the Mini has no Photos library to read.
    id: 'osxphotos',
    command: 'osxphotos',
    versionArgs: ['--version'],
    manual: true,
    role: 'media-intake',
    why: 'Sends the videos in the Apple Photos album "Studio" to the Studio Inbox — it is how the job reads that album.',
    fixHint: 'brew install pipx && pipx install osxphotos   (it lands in ~/.local/bin, which the media-intake job also looks in)',
  },
  {
    id: 'claude',
    command: 'claude',
    versionArgs: ['--version'],
    manual: true,
    why: 'The agent sessions the loops run in.',
    fixHint: 'Install Claude Code from https://claude.com/claude-code (it lands in ~/.local/bin).',
  },
];

/**
 * The container runtime. Deliberately NOT a row in REQUIRED_TOOLS, because
 * the two machines legitimately answer it differently: the MacBook runs
 * Docker Desktop, the Mac Mini runs Colima (headless, no login session to
 * hang a GUI app on). Requiring a specific one would have failed a working
 * machine.
 *
 * What actually matters is that `docker info` answers — a runtime that is
 * installed but not running is worth nothing. That is the check; how it got
 * there is not our business.
 *
 * The related trap, from 2026-08-21: probing this over SSH reported "lima not
 * found" on a machine where Colima was running perfectly, because a
 * non-interactive shell has no /opt/homebrew/bin on its PATH. A probe that
 * contradicts itself is a statement about the instrument, not the machine.
 */
const CONTAINER_RUNTIME = {
  id: 'container-runtime',
  why: 'No container runtime means no local database, which means the visual gates cannot run at all.',
  candidates: [
    { id: 'colima', command: 'colima', brew: 'colima', note: 'headless — the right choice on a machine with no one logged in' },
    { id: 'docker-desktop', command: 'docker', brew: null, note: 'Docker Desktop — the usual choice on a laptop' },
  ],
  fixHint: 'brew install colima docker && colima start   (headless), or install Docker Desktop and open it.',
};

// --- model files ------------------------------------------------------------

/**
 * Large files a node needs on disk that no package manager installs.
 *
 * TRUSTED BY CHECKSUM, NEVER BY NAME. A 1.6 GB download that dies at 80%
 * leaves a file with exactly the right name, and whisper-cli loading a
 * truncated model fails in ways that look like a transcription bug rather than
 * a missing file. So "present" means: the size matches AND the SHA-256 matches
 * the one Hugging Face publishes for that file (its Git LFS pointer, `oid
 * sha256:` — read 2026-10-05 from
 * https://huggingface.co/ggerganov/whisper.cpp/raw/main/ggml-large-v3-turbo.bin).
 *
 * `role` scopes a model to the machine that owns that job (lib/nodeRoles.js).
 * The laptop does not transcribe, so it is not asked to carry 1.6 GB it would
 * never read; on the machine that owns studio-worker, a missing model is a FAIL.
 */
const REQUIRED_MODELS = [
  {
    id: 'whisper-large-v3-turbo',
    file: 'ggml-large-v3-turbo.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin',
    sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69',
    sizeBytes: 1624555275,
    role: 'studio-worker',
    why: 'The speech-to-text model whisper-cli reads to transcribe Studio recordings.',
  },
];

/** Where model files live — beside the rest of the Studio's disk (~/Studio). */
function studioModelsDir(homedir = os.homedir()) {
  return path.join(homedir, 'Studio', 'models');
}

function modelPath(model, homedir = os.homedir()) {
  return path.join(studioModelsDir(homedir), model.file);
}

/**
 * The tools THIS machine must have: every tool with no `role`, plus those whose
 * job it owns. A machine this system cannot identify owns nothing, so it is
 * asked only for the shared ones.
 */
function toolsForNode(nodeName) {
  const owned = new Set(nodeRoles.rolesOwnedBy(nodeName));
  return REQUIRED_TOOLS.filter((tool) => !tool.role || owned.has(tool.role));
}

/** The models THIS machine must carry — those whose job it owns. */
function modelsForNode(nodeName) {
  const owned = new Set(nodeRoles.rolesOwnedBy(nodeName));
  return REQUIRED_MODELS.filter((model) => owned.has(model.role));
}

/**
 * Is the file at `filePath` really `model`?
 *
 *   present         size and SHA-256 both match
 *   missing         no file there
 *   wrong-size      a file, but not the right length (a partial download)
 *   wrong-checksum  right length, wrong bytes (corruption, or a different file)
 *   unreadable      a file we could not read — CANNOT TELL, never a pass
 *
 * Size first because it is free and is what a partial download gets wrong;
 * the hash second because it is what catches everything else.
 */
function checkModelFile(filePath, model) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return { state: 'missing', detail: `no file at ${filePath}` };
    return { state: 'unreadable', detail: error?.message || String(error) };
  }
  if (!stat.isFile()) return { state: 'unreadable', detail: `${filePath} is not a file` };
  if (stat.size !== model.sizeBytes) {
    return { state: 'wrong-size', detail: `${stat.size} bytes, expected ${model.sizeBytes}` };
  }
  let digest;
  try {
    digest = sha256OfFile(filePath);
  } catch (error) {
    return { state: 'unreadable', detail: error?.message || String(error) };
  }
  if (digest !== model.sha256) {
    return { state: 'wrong-checksum', detail: `SHA-256 ${digest}, expected ${model.sha256}` };
  }
  return { state: 'present', detail: `SHA-256 ${digest}` };
}

function sha256OfFile(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(read === buffer.length ? buffer : buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

// --- the repos --------------------------------------------------------------

/**
 * The four checkouts a node carries, and where each one goes.
 *
 * The homes are NOT written down here — they come from
 * scripts/builder/taskRepo.js, which is what the loops themselves use to
 * decide where a `repo:` tagged ticket gets built. If this table invented its
 * own answer, a node could be "fully provisioned" by this script and still
 * escalate every ticket for a repo it demonstrably has.
 */
const REPO_URLS = {
  starcaster: 'https://github.com/mentor24-maker/starcaster.git',
  normie: 'https://github.com/mentor24-maker/normie.git',
  pulse: 'https://github.com/mentor24-maker/pulse.git',
  vault: 'https://github.com/mentor24-maker/daneofearth-vault.git',
};

const REPO_WHY = {
  starcaster: 'The platform, and the home of every ops command on this list.',
  normie: 'A sibling product; Loop Queue tickets tagged repo:normie build here.',
  pulse: 'The scheduled pipelines, and the launchd installer this script wants to call.',
  vault: 'Canon. Doctrine that every session reads lives here, not in a repo.',
};

function requiredRepos() {
  return Object.keys(REPO_URLS).map((name) => ({
    name,
    home: taskRepo.repoHome(name),
    url: REPO_URLS[name],
    why: REPO_WHY[name],
  }));
}

/**
 * The other places a checkout might actually be sitting.
 *
 * This exists because of a real finding on the first run of `doctor:node`
 * (2026-08-30): `pulse` is not at the home taskRepo derives for it
 * (`<siblings>/pulse`) — it is directly in the home folder. Two consequences,
 * and the second is the dangerous one:
 *
 *   1. `resolveTaskRepo` reports pulse as "not checked out on this machine"
 *      and escalates every repo:pulse ticket, on the ONE machine that has it.
 *   2. A provisioner that only knew the expected home would happily clone a
 *      SECOND copy on top — two checkouts of the same repo, diverging, with
 *      nothing to say which one anybody is editing.
 *
 * So this reports the discrepancy rather than papering over it. It deliberately
 * does NOT change where the loops build: that is `taskRepo.repoHome`'s answer,
 * it is what loop-build already uses, and quietly relocating it from inside a
 * provisioning script would be a behaviour change to the build lane hidden in
 * an ops tool. Where pulse should live is a decision, and it is Dane's.
 */
function findRepoElsewhere(name, expectedHome, { homedir = os.homedir(), exists = fs.existsSync } = {}) {
  const siblings = path.dirname(REPO_ROOT);
  const candidates = [
    path.join(homedir, name),
    path.join(homedir, 'WebApps', name),
    path.join(siblings, name),
  ];
  for (const candidate of candidates) {
    if (candidate === expectedHome) continue;
    if (exists(path.join(candidate, '.git'))) return candidate;
  }
  return null;
}

// --- config that is derived from a path, not typed --------------------------

/**
 * The per-project folder Claude Code keeps its memory in.
 *
 * Its NAME is derived from the checkout's absolute path — every separator
 * becomes a dash — which means it is different on every machine and cannot be
 * copied across. That is the specific step the old setup document got wrong:
 * copying `.claude` from one Mac put the memory under the OTHER machine's
 * folder name, where nothing would ever read it, and no error was produced
 * because an empty memory folder is a perfectly normal state.
 */
function claudeProjectSlug(checkoutPath) {
  return String(checkoutPath || '').replace(/[^A-Za-z0-9]/g, '-');
}

function claudeMemoryDir(checkoutPath, homedir = os.homedir()) {
  return path.join(homedir, '.claude', 'projects', claudeProjectSlug(checkoutPath), 'memory');
}

// --- the steps that touch a live credential ---------------------------------

/**
 * The secrets boundary, as data.
 *
 * Every one of these needs a real credential typed by Dane. No agent session
 * and no script may hold the value (docs/DOCTRINE.md §4.1, vault
 * OPERATIONS.md SOP 6) — so the provisioner does not attempt them, does not
 * fail on them, and does not quietly skip them either. It PRINTS them, in the
 * block below, and reports them as WAITING.
 *
 * They are in this file so the two callers cannot disagree about what counts
 * as a secret. A step that moved out of this list by accident would be a step
 * an unattended pass tried to run.
 */
const SECRET_STEPS = [
  {
    id: 'doppler-login',
    title: 'Log this machine in to Doppler',
    command: 'doppler login',
    why: 'Every secret the repo reads comes through Doppler. Until this is done, every ops command fails.',
  },
  {
    id: 'gh-login',
    title: 'Log this machine in to GitHub, and hand git the same credentials',
    command: 'gh auth login && gh auth setup-git',
    why: 'Without the second command, pushes prompt for a password forever and a scheduled job hangs instead of failing.',
  },
  {
    id: 'doppler-scope',
    title: 'Point the checkout at the right Doppler project',
    command: 'doppler setup --project starcaster --config dev --no-interactive',
    why: 'Scoping is per folder. An unscoped checkout reads no secrets and says so unhelpfully.',
    // Safe to automate ONCE doppler-login has happened: it selects a project,
    // it does not reveal or transmit a value. The provisioner runs it.
    automatableAfter: 'doppler-login',
  },
  {
    id: 'claude-login',
    title: 'Log this machine in to Claude Code',
    command: 'claude   (then follow the sign-in prompt, once)',
    why: 'The loops run as agent sessions; an unauthenticated CLI exits immediately and the queue silently stops moving.',
  },
];

/**
 * Render a prompt block. ONE renderer, so the shell script and the checker
 * produce a byte-identical block — the operator learns to recognise it once.
 */
function promptBlock(step) {
  return [
    '::: PROMPT FOR DANE :::',
    `  ${step.title}`,
    `  Why: ${step.why}`,
    '',
    `  ${step.command}`,
    ':::::::::::::::::::::::',
  ].join('\n');
}

// --- schedules --------------------------------------------------------------

/**
 * How each exclusive job's SCHEDULE gets installed on the machine that owns
 * it. Which machine owns what is lib/nodeRoles.js's answer and is not
 * repeated here; this only says "and how do you install it once you know".
 *
 * `blocked` is the honest entry for a job THIS PROVISIONER CANNOT INSTALL, and
 * the reason is the whole of what the field carries. Usually the installer does
 * not exist yet; sometimes it exists somewhere this script cannot reach it (the
 * two pulse pipelines below). Reading the field as "no installer exists" is what
 * put a false sentence in doctor:node's report about two live, working jobs
 * (task 86bbw9nbj, round 3), so every reader states the meaning and prints this
 * reason for the why.
 * It is reported as CANNOT DO YET — loudly, every run — and never as a pass.
 * A provisioning script that reported success across the board while quietly
 * installing no scheduled jobs would be a green check on a machine that does
 * nothing, which is the exact failure this whole plan was written against.
 */
const JOB_SCHEDULES = {
  'bus-relay': {
    installer: 'scripts/install_bus_relay.sh',
    status: 'scripts/install_bus_relay.sh --status',
    label: 'com.starcaster.bus-relay',
  },
  // No schedule of its own: it runs on the bus relay's wake
  // (scripts/run_bus_relay.sh), so the relay's schedule IS this job's schedule,
  // and its status is the relay's status (ticket 86bcxn69z).
  'broken-links-check': {
    installer: 'scripts/install_bus_relay.sh',
    status: 'scripts/install_bus_relay.sh --status',
    label: 'com.starcaster.bus-relay',
  },
  'db-refresh': {
    manual: true,
    why: 'Deliberately has no schedule. It spends production disk IO and wants a person nearby; '
      + 'six unattended runs in one day took every client site down on 2026-08-17.',
  },
  'loop-build': {
    blocked: 'The loops run inside a long-lived agent session, not a launchd job — there is no installer in this repo yet. '
      + 'Start them by hand on the owning machine and record how, then this row gets an installer.',
  },
  'loop-review': {
    blocked: 'Same as loop-build — one session runs both lanes.',
  },
  'disk-keeper': {
    installer: 'scripts/install_disk_keeper.sh',
    status: 'scripts/install_disk_keeper.sh --status',
    label: 'com.starcaster.disk-keeper',
  },
  'studio-worker': {
    installer: 'scripts/install_studio_worker.sh',
    status: 'scripts/install_studio_worker.sh --status',
    label: 'com.starcaster.studio-worker',
  },
  'site-import-worker': {
    installer: 'scripts/install_site_import_worker.sh',
    status: 'scripts/install_site_import_worker.sh --status',
    label: 'com.starcaster.site-import-worker',
  },
  'media-intake': {
    installer: 'scripts/install_media_intake.sh',
    status: 'scripts/install_media_intake.sh --status',
    label: 'com.starcaster.media-intake',
  },
  'substack-notes-search': {
    installer: 'scripts/install_substack_notes_search.sh',
    status: 'scripts/install_substack_notes_search.sh --status',
    label: 'com.starcaster.substack-notes-search',
  },
  'reddit-watch': {
    installer: 'scripts/install_reddit_watch.sh',
    status: 'scripts/install_reddit_watch.sh --status',
    label: 'com.starcaster.reddit-watch',
  },
  'weekly-report': {
    installer: 'scripts/install_weekly_report.sh',
    status: 'scripts/install_weekly_report.sh --status',
    label: 'com.starcaster.weekly-report',
  },
  // THE TWO PULSE PIPELINES. Still blocked, and the REASON has changed — which
  // is the whole point of writing it out rather than leaving a ticket id
  // (task 86bbw9nbj, 2026-09-12).
  //
  // It used to read "pulse's bin/install-launchd.sh is NODES Slice B and is not
  // written yet". That installer now exists: pulse PR #4 generates each plist
  // from the machine it runs on, which is exactly what Slice B asked for. So the
  // old sentence would have sent a reader looking for a script that was already
  // there.
  //
  // What blocks these rows now is narrower and is about THIS file, not pulse:
  // `scripts/verify_node_roles.mjs` resolves `installer` against the starcaster
  // checkout (`path.join(MAIN_CHECKOUT, job.installer)`), so a path in another
  // repo is not something this provisioner can express, let alone run. Giving
  // these rows an installer they cannot reach would make the provisioner report
  // a green check for a schedule it never touched — the precise failure the
  // NODES plan was written against, arriving through the fix for it.
  //
  // NO `blockedBy`, deliberately. There is no ticket for cross-repo installers,
  // and inventing one to fill this field would be worse than leaving it empty:
  // `doctor_node.mjs` prints it as "Blocked by ticket X", and a reader who goes
  // looking for a ticket that says nothing about this loses more time than one
  // who reads the sentence above.
  'channel-steward': {
    blocked: 'The installer exists but lives in the pulse repo (bin/install-launchd.sh, which generates each '
      + 'plist from the machine it runs on). This provisioner only runs installers inside the starcaster '
      + 'checkout — scripts/verify_node_roles.mjs joins `installer` onto MAIN_CHECKOUT — so it cannot call it, '
      + 'and claiming it could would report a green check on a schedule nothing installed. Install it by hand '
      + 'from the pulse checkout, and `bin/install-launchd.sh --status` says whether it took.',
  },
  'librarian-sweep': {
    blocked: 'Same installer, same repo, same limitation as channel-steward above — pulse\'s '
      + 'bin/install-launchd.sh installs both pipelines, and this provisioner can only reach installers inside '
      + 'the starcaster checkout. Install it by hand from the pulse checkout; `bin/install-launchd.sh --status` '
      + 'says whether it took.',
  },
  openclaw: {
    installer: 'scripts/install_openclaw.sh',
    status: 'scripts/install_openclaw.sh --status',
    label: 'com.starcaster.openclaw',
  },
  // AN INSTALLER, NOT `blocked`, though it cannot install until Dane has added
  // BROWSER_DOOR_SECRET to Doppler prd: the installer refuses without it and
  // prints the PROMPT FOR DANE block itself, which is the same answer `blocked`
  // would give — and once the secret exists, `provision:node --apply` can
  // install it with no further code change (86bcrmbdw).
  'browser-door': {
    installer: 'scripts/install_browser_door.sh',
    status: 'scripts/install_browser_door.sh --status',
    label: 'com.starcaster.browser-door',
  },
  // BLOCKED ON A SIGN-IN, NOT ON CODE. The installer exists and works; what it
  // must not do yet is run, because the worker would post through a browser that
  // is not signed in to YouTube (86bcfbvvq, after ~2026-10-13). As `installer`,
  // `provision:node --apply` would install it the moment this merged.
  'youtube-outreach-worker': {
    blocked: 'Its installer is scripts/install_youtube_outreach_worker.sh, and it must not run until Outreach '
      + 'wizard 2/19 is live on main and docs/SQL/outreach_expected_account.sql has been run — before that, the '
      + 'worker posts as hard-coded accounts nobody confirmed (and the Substack one is wrong). After both, run the '
      + 'installer on the Mini and change this row to `installer`.',
    blockedBy: '86bcrmba0',
  },
  'pipeline-pulse': {
    installer: 'scripts/install_pipeline_pulse.sh',
    status: 'scripts/install_pipeline_pulse.sh --status',
    label: 'com.starcaster.pipeline-pulse',
  },
  'youtube-media': {
    blocked: 'Installing it needs two things only the operator can produce — the shared secret the worker '
      + 'and StarCaster both hold, and the Settings > APIs record pointing at it — so the launchd job is '
      + 'slice 4 (86bbjve6q) by design, not an oversight. The numbered sequence is workers/youtube-media/README.md.',
    blockedBy: '86bbjve6q',
  },
};

/** The schedules that matter on THIS machine — the jobs it actually owns. */
function schedulesForNode(nodeName) {
  return nodeRoles.rolesOwnedBy(nodeName).map((role) => ({
    role,
    ...(JOB_SCHEDULES[role] || { blocked: `No installer is registered for "${role}" in lib/nodeProvision.js.` }),
  }));
}

module.exports = {
  CONTAINER_RUNTIME,
  JOB_SCHEDULES,
  REPO_ROOT,
  REPO_URLS,
  REQUIRED_MODELS,
  REQUIRED_TOOLS,
  SECRET_STEPS,
  claudeMemoryDir,
  checkModelFile,
  claudeProjectSlug,
  findRepoElsewhere,
  modelPath,
  modelsForNode,
  toolsForNode,
  pinnedNodeVersion,
  promptBlock,
  requiredRepos,
  schedulesForNode,
  studioModelsDir,
};
