#!/usr/bin/env node
/**
 * `npm run doctor:node` — is this MACHINE a valid node?
 *
 * WHY THIS EXISTS, AND WHY IT IS NOT `npm run doctor`
 * `doctor` answers "is this FOLDER able to run?" — Docker, the built files,
 * which database this checkout points at. Those are per-worktree questions and
 * a machine can fail every one of them while being a perfectly good node.
 *
 * This answers the other question, the one that had no command at all: does
 * this machine have the identity, the toolchain, the checkouts, the config and
 * the schedules that make it a place work can run? Until now that was a
 * seven-page document (ClickUp doc 2kydhxeu-754) and a person reading down it.
 *
 * Section 6 asks the one doctrine names that the rest of this file cannot:
 * did the roles come BACK after the machine last restarted (vault
 * `doctrine/NODES.md` §5, principle P5). It is a read; `npm run node:verify`
 * is what confirms, which is why the promise below survives.
 *
 * READ-ONLY. It installs nothing, starts nothing and writes nothing. Running
 * it on a machine that is on fire is always safe — which is the point, because
 * it is what you run BEFORE deciding whether to provision.
 *
 * THREE STATES, NEVER TWO
 *   PASS         checked, and correct.
 *   FAIL         checked, and wrong — with the command that fixes it.
 *   CANNOT TELL  not checked. Never rendered as a pass.
 *
 * The third one is the whole reason this file is careful. On 2026-08-21 a
 * probe of the Mac Mini reported the container runtime as fatally broken; it
 * was not, and never had been. The probe ran over a non-interactive SSH
 * session with no /opt/homebrew/bin on its PATH, so `colima` could not find
 * `limactl`. Everything it said was consistent with a machine that was working
 * fine, and a day was spent on it. A check that cannot see is not a check that
 * failed — and the two must not print the same way (docs/DOCTRINE.md §3.11).
 *
 * Exit codes, because scripts branch on this:
 *   0  no failures (there may still be CANNOT TELLs — read them)
 *   1  at least one FAIL
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const nodeRoles = require('../lib/nodeRoles.js');
const provision = require('../lib/nodeProvision.js');
const nodeBackup = require('../lib/nodeBackup.js');
const heartbeat = require('../lib/nodeHeartbeat.js');
const rebootTest = require('../lib/nodeRebootTest.js');
const timeMachine = require('../lib/nodeTimeMachine.js');
const diskTicket = require('../lib/diskSpaceTicket.js');
const { resolveDiskFloorBytes, freeBytesFor } = require('../workers/studio/ingest.js');
const remoteProbe = require('./builder/remoteProbe.js');
const { sshRoutedMachines } = require('./builder/strandedLocalWork.js');
const { mainCheckoutDir } = await import('./lib/main_checkout.mjs');

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN_CHECKOUT = mainCheckoutDir(HERE);

// --- output -----------------------------------------------------------------

const tty = process.stdout.isTTY;
const paint = (code, text) => (tty ? `\u001b[${code}m${text}\u001b[0m` : text);
const green = (t) => paint('32', t);
const red = (t) => paint('31', t);
const yellow = (t) => paint('33', t);
const dim = (t) => paint('2', t);
const bold = (t) => paint('1', t);

const out = [];
let failures = 0;
let cannotTell = 0;

const heading = (text) => out.push('', bold(text));

function pass(text, detail) {
  out.push(`  ${green('PASS')}  ${text}`);
  if (detail) out.push(`        ${dim(detail)}`);
}

function fail(text, fix, detail) {
  failures += 1;
  out.push(`  ${red('FAIL')}  ${text}`);
  if (detail) out.push(`        ${dim(detail)}`);
  if (fix) out.push(`        ${yellow('→')} ${fix}`);
}

/**
 * Not a pass and not a failure. `why` is required and is not decoration: a
 * CANNOT TELL whose reason is missing is indistinguishable from a bug in this
 * script, and the operator has no way to judge how much it matters.
 */
function unknown(text, why, fix) {
  cannotTell += 1;
  out.push(`  ${yellow('????')}  ${text}`);
  out.push(`        ${dim(`cannot tell: ${why}`)}`);
  if (fix) out.push(`        ${yellow('→')} ${fix}`);
}

/** Neither a check nor a problem — a step that is waiting on Dane. */
function waiting(text, detail) {
  out.push(`  ${yellow('WAIT')}  ${text}`);
  if (detail) out.push(`        ${dim(detail)}`);
}

function note(text) {
  out.push(`        ${dim(text)}`);
}

// --- helpers ----------------------------------------------------------------

/**
 * Run a command and capture its output.
 *
 * Returns three states of its own, mirroring the report: `ran` says whether
 * the command was even found. "The tool is missing" and "the tool ran and
 * disagreed with us" are different findings and this is where they separate.
 */
function sh(command, args, options = {}) {
  try {
    const text = execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeoutMs ?? 15000,
      cwd: options.cwd,
    });
    return { ran: true, ok: true, text: String(text).trim() };
  } catch (error) {
    const found = error?.code !== 'ENOENT';
    return {
      ran: found,
      ok: false,
      text: String(error?.stdout || error?.stderr || '').trim(),
      error: error?.message || String(error),
    };
  }
}

function has(command) {
  return sh('command', ['-v', command]).ok || sh(command, ['--version']).ran;
}

/** First version-looking token in a version banner. */
function versionOf(text) {
  const m = String(text || '').match(/\d+\.\d+(\.\d+)?/);
  return m ? m[0] : null;
}

// --- 1. identity ------------------------------------------------------------
// First, because every other answer is conditional on it. A machine that does
// not know which node it is cannot be told whether it has the right schedules,
// and reporting on the schedules anyway would be reporting on a guess.

heading('IDENTITY — which node is this?');

const node = nodeRoles.thisNode();
const knownNode = nodeRoles.isKnownNode(node.name);

if (node.source === 'file' && knownNode) {
  pass(`This machine is ${bold(node.name)}.`, `declared in ${node.file}`);
} else if (node.source === 'file' && !knownNode) {
  fail(
    `${node.file} says "${node.raw}", which is not a node this system knows.`,
    `echo ${nodeRoles.KNOWN_NODES[0]} > ${node.file}      ${dim(`# or: ${nodeRoles.KNOWN_NODES.slice(1).join(', ')}`)}`,
    `Known machines: ${nodeRoles.KNOWN_NODES.join(', ')}. Every exclusive job will refuse to run until this is fixed.`,
  );
} else if (knownNode) {
  // The hostname happens to match. That is luck, not a statement — renaming
  // the Mac in System Settings would silently un-provision it.
  fail(
    `This machine has no identity file; it is being recognised by its hostname alone.`,
    `echo ${node.name} > ${node.file}`,
    'A hostname is a guess we accept when there is no statement. Rename the Mac and every guard stops recognising it.',
  );
} else {
  fail(
    `This machine has not been told which node it is (it called itself "${node.name || '(nothing)'}").`,
    `echo ${nodeRoles.KNOWN_NODES[0]} > ${node.file}      ${dim(`# or: ${nodeRoles.KNOWN_NODES.slice(1).join(', ')}`)}`,
    'Until this exists, every exclusive job refuses out loud — which is correct, and is also a machine doing nothing.',
  );
}

// --- 2. toolchain -----------------------------------------------------------

heading('TOOLCHAIN — the commands a node needs');

// The pin is a property of the CODE, so it is read from the checkout this
// script lives in — not from MAIN_CHECKOUT. Reading it from the main checkout
// made this report CANNOT TELL whenever it ran from a worktree whose branch
// had not merged yet, which is a statement about git, not about the machine.
const pinnedNode = provision.pinnedNodeVersion();

for (const tool of provision.toolsForNode(node.name)) {
  const probe = sh(tool.command, tool.versionArgs);

  if (!probe.ran) {
    const fix = tool.brew ? `brew install ${tool.brew}` : tool.fixHint;
    fail(`${tool.command} is not on this machine's PATH.`, fix, tool.why);
    continue;
  }

  const version = versionOf(probe.text) || '(version not reported)';

  if (!tool.pinned) {
    pass(`${tool.command} ${version}`, tool.why);
    continue;
  }

  // The pinned one. Two nodes running different Node versions is drift that
  // nobody chose, and it was already real between these two machines.
  if (!pinnedNode) {
    unknown(
      `${tool.command} ${version} — cannot confirm it is the pinned version.`,
      'This checkout has no readable .nvmrc, so there is nothing to compare against.',
      'Restore .nvmrc from git.',
    );
  } else if (version === pinnedNode) {
    pass(`${tool.command} ${version} — matches the pin in .nvmrc.`, tool.why);
  } else {
    fail(
      `${tool.command} is ${version}, but this repo pins ${pinnedNode}.`,
      'nvm install      (run it inside the checkout — it reads .nvmrc)',
      'Version drift between nodes is the class of thing NODES exists to stop. The two machines had already drifted apart without anyone choosing to.',
    );
  }
}

// The container runtime, which the two machines answer differently on purpose.
const runtimeInstalled = provision.CONTAINER_RUNTIME.candidates.filter((c) => has(c.command));
const dockerInfo = sh('docker', ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 20000 });

if (dockerInfo.ok && dockerInfo.text) {
  pass(`Container runtime is running (Docker server ${dockerInfo.text}).`, provision.CONTAINER_RUNTIME.why);
} else if (runtimeInstalled.length === 0) {
  fail(
    'No container runtime is installed.',
    provision.CONTAINER_RUNTIME.fixHint,
    provision.CONTAINER_RUNTIME.why,
  );
} else if (dockerInfo.ran) {
  // `docker` was FOUND and answered "no daemon". That is a real, knowable
  // state — the runtime is installed and stopped — and reporting it as
  // CANNOT TELL would be its own kind of dishonesty, the opposite one: hiding
  // a fact behind caution. `npm run doctor` calls this a failure too, and the
  // two must not disagree about the same machine.
  fail(
    'A container runtime is installed, but it is not running.',
    'colima start      (or open Docker Desktop and wait for the whale to settle)',
    provision.CONTAINER_RUNTIME.why,
  );
} else {
  // The genuinely ambiguous branch: something is installed by the look of the
  // filesystem, but `docker` was not even on this shell's PATH. That is the
  // exact shape of the 2026-08-21 false alarm — the Mini's runtime was healthy
  // and had always been; the probe ran over a non-interactive SSH session with
  // no /opt/homebrew/bin, so `colima` could not find `limactl`, and a day went
  // into a machine that was fine. A probe that cannot see is not a machine
  // that is broken.
  const names = runtimeInstalled.map((c) => c.command).join(', ');
  unknown(
    `A container runtime looks installed (${names}) but \`docker\` is not on this shell's PATH.`,
    'This is very likely the probe, not the machine — a non-interactive shell has no /opt/homebrew/bin. '
      + 'Re-run it in a login shell (ssh <host> \'zsh -lc "npm run doctor:node"\') before believing anything here.',
    'Check it in a login shell first; only then treat it as a real fault.',
  );
}

// --- 2b. model files --------------------------------------------------------
// Checked by SHA-256, never by name: a download that died at 80% leaves a file
// with exactly the right name (lib/nodeProvision.js REQUIRED_MODELS). Only the
// models of jobs this machine owns are required here.

heading('MODELS — large files the jobs on this node read');

if (!knownNode) {
  unknown(
    'Cannot say which models this machine needs.',
    'It does not know which node it is (see IDENTITY), and models follow the jobs a node owns.',
  );
} else {
  const needed = provision.modelsForNode(node.name);
  if (needed.length === 0) {
    note(`${node.name} owns no job that reads a model file.`);
  }
  for (const model of needed) {
    const where = provision.modelPath(model);
    const fix = 'npm run provision:node:apply      (downloads it and checks it before keeping it)';
    const result = provision.checkModelFile(where, model);
    if (result.state === 'present') {
      pass(`${model.file} — checksum verified.`, `${where} · ${model.why}`);
    } else if (result.state === 'missing') {
      fail(`${model.file} is not on this machine.`, fix, `${where} · ${model.why}`);
    } else if (result.state === 'wrong-size') {
      fail(`${model.file} is the wrong size — most likely a download that did not finish.`, fix, `${where} · ${result.detail}`);
    } else if (result.state === 'wrong-checksum') {
      fail(`${model.file} does not match its published checksum.`, fix, `${where} · ${result.detail}`);
    } else {
      unknown(`${model.file} could not be read.`, result.detail, `ls -l ${where}`);
    }
  }
}

// --- 3. repos ---------------------------------------------------------------

heading('REPOS — the checkouts on this machine');

for (const repo of provision.requiredRepos()) {
  if (!repo.home) {
    unknown(`${repo.name}: cannot work out where it belongs.`, 'scripts/builder/taskRepo.js returned no home for it.');
    continue;
  }
  if (!fs.existsSync(path.join(repo.home, '.git'))) {
    // "Missing" and "somewhere else" are different problems with different
    // fixes, and cloning is only the right answer to the first one. Saying
    // "not checked out" about a repo that is plainly on the machine is the
    // kind of confidently wrong reading this whole file is written against.
    const elsewhere = provision.findRepoElsewhere(repo.name, repo.home);
    if (elsewhere) {
      fail(
        `${repo.name} is on this machine at ${elsewhere}, but the loops look for it at ${repo.home}.`,
        `Decide which: move it (mv ${elsewhere} ${repo.home}), or change its home in scripts/builder/taskRepo.js.`,
        `Until they agree, every Loop Queue ticket tagged repo:${repo.name} escalates on the one machine that HAS the repo. `
          + 'Not auto-corrected: where a repo lives is a decision, and moving it from inside an ops tool would change where the build lane works without a commit saying so.',
      );
    } else {
      fail(
        `${repo.name} is not checked out at ${repo.home}.`,
        `git clone ${repo.url} ${repo.home}`,
        `${repo.why} A Loop Queue ticket tagged repo:${repo.name} escalates on this machine until it is here.`,
      );
    }
    continue;
  }

  // Present. Is it current? A stale checkout is not a failure — it is a
  // machine quietly running last week's code, which is worth saying out loud.
  const head = sh('git', ['-C', repo.home, 'rev-parse', '--short', 'HEAD']);
  const fetched = sh('git', ['-C', repo.home, 'rev-list', '--count', 'HEAD..@{upstream}'], { timeoutMs: 10000 });

  if (!head.ok) {
    unknown(`${repo.name} is at ${repo.home} but git could not read it.`, head.error || 'git rev-parse failed.');
  } else if (!fetched.ok) {
    unknown(
      `${repo.name} at ${head.text} — cannot tell how far behind it is.`,
      'No upstream is configured, or the last fetch is too old to compare against. This reads only what is already on disk; it does not reach the network.',
      `git -C ${repo.home} fetch`,
    );
  } else {
    const behind = Number(fetched.text) || 0;
    if (behind === 0) {
      pass(`${repo.name} at ${head.text} — up to date with its last fetch.`);
    } else {
      fail(
        `${repo.name} is ${behind} commit${behind === 1 ? '' : 's'} behind (${head.text}).`,
        `git -C ${repo.home} pull`,
        repo.name === 'vault'
          ? 'A stale vault means this machine is reading old canon — the Mini was 30 commits behind on 2026-08-22 and was missing the very doctrine page it was working from.'
          : repo.why,
      );
    }
  }
}

// --- 4. config --------------------------------------------------------------

heading('CONFIG — settings that are per machine, not in git');

// The Claude memory folder, whose NAME is derived from the checkout path. This
// is the step the old document got wrong: copying `.claude` between machines
// puts the memory under the other machine's folder name, where nothing reads
// it, and an empty memory folder is a perfectly normal state so nothing errors.
const memoryDir = provision.claudeMemoryDir(MAIN_CHECKOUT);
if (fs.existsSync(memoryDir)) {
  const count = fs.readdirSync(memoryDir).filter((f) => f.endsWith('.md')).length;
  pass(`Claude memory folder exists for this checkout.`, `${memoryDir} (${count} file${count === 1 ? '' : 's'})`);
} else {
  fail(
    'This checkout has no Claude memory folder.',
    `mkdir -p ${memoryDir}`,
    'Its name is derived from the checkout path, so it differs on every machine and cannot be copied across. '
      + 'An empty memory folder looks exactly like a working one, which is why this is checked rather than assumed.',
  );
}

// Doppler scoping is per folder, and an unscoped checkout fails every ops
// command with a message about a missing project rather than a missing login.
const dopplerProject = sh('doppler', ['configure', 'get', 'project', '--plain'], { cwd: MAIN_CHECKOUT });
const dopplerConfig = sh('doppler', ['configure', 'get', 'config', '--plain'], { cwd: MAIN_CHECKOUT });

if (!dopplerProject.ran) {
  unknown('Cannot tell whether Doppler is scoped to this checkout.', 'The doppler command is not installed, so there is nothing to ask.');
} else if (!dopplerProject.ok || !dopplerProject.text) {
  fail(
    'Doppler is not scoped to this checkout.',
    'doppler setup --project starcaster --config dev --no-interactive',
    'Scoping is per folder. Without it every ops command fails, and the message names a missing project rather than a missing setup.',
  );
} else if (dopplerProject.text === 'starcaster') {
  pass(`Doppler scoped to ${dopplerProject.text}/${dopplerConfig.text || '(no config)'}.`);
} else {
  fail(
    `Doppler in this checkout is scoped to "${dopplerProject.text}", not starcaster.`,
    'doppler setup --project starcaster --config dev --no-interactive',
  );
}

// GitHub credentials. Never reads a token — only asks whether one WORKS, which
// is all that can be verified without handling the value (DOCTRINE §4.1).
//
// The test is the OUTCOME, not the mechanism, and that distinction cost this
// check a rewrite. The first version asked whether `gh auth setup-git` had been
// run, by parsing `gh auth status` prose. It reported this laptop as broken —
// and the laptop pushes perfectly, because it authenticates through macOS's
// osxkeychain helper instead. Two things were wrong with that: it tested one
// blessed route to a result rather than the result, and it parsed a sentence
// gh is free to reword. Telling a working machine to fix itself is exactly the
// failure this whole ticket exists to prevent, one level up.
//
// GIT_TERMINAL_PROMPT=0 is what makes this honest: without it git would sit
// waiting for a password and the probe would hang rather than answer. With it,
// a machine that cannot authenticate fails immediately and says so — which is
// also precisely how a scheduled job experiences the same fault.
const ghAuth = sh('gh', ['auth', 'status'], { timeoutMs: 20000 });
const gitReach = sh('git', ['ls-remote', provision.REPO_URLS.starcaster, 'HEAD'], {
  timeoutMs: 25000,
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' },
});

if (gitReach.ok) {
  pass('git can reach GitHub without prompting for anything.');
} else if (!ghAuth.ran) {
  unknown(
    'git could not reach GitHub, and there is no gh to ask why.',
    'It may be the network rather than the credentials — this cannot tell the two apart on its own.',
    'brew install gh && gh auth login && gh auth setup-git',
  );
} else if (!ghAuth.ok) {
  fail(
    'GitHub is not authenticated on this machine.',
    'gh auth login && gh auth setup-git',
    'The second half matters as much as the first: without it a push waits for a password, and a scheduled job HANGS rather than failing — which looks like a job that is still working.',
  );
} else {
  fail(
    'GitHub is logged in, but git itself cannot authenticate without prompting.',
    'gh auth setup-git',
    'A push from a scheduled job will hang waiting for a password nobody is there to type. Any credential helper will do; gh just sets one up for you.',
  );
}

// --- 5. schedules -----------------------------------------------------------

heading('SCHEDULES — the jobs this node owns, and whether they are installed');

if (!knownNode) {
  unknown(
    'Cannot tell which jobs this machine should be running.',
    'It has no recognised identity (see IDENTITY above), and guessing which node it is would mean reporting on the wrong machine\'s jobs.',
  );
} else {
  const owned = provision.schedulesForNode(node.name);
  if (owned.length === 0) {
    note(`${node.name} owns no exclusive jobs.`);
  }
  for (const job of owned) {
    if (job.blocked) {
      // CANNOT DO YET. Loud, every run, and never a pass — the whole reason
      // this ticket did not ship a green-across-the-board provisioner.
      //
      // The headline says what `blocked` MEANS — this provisioner cannot install
      // it — and never why, because why is `job.blocked`'s job and it is printed
      // on the very next line. It used to assert "no installer exists", which was
      // true of every blocked row until 2026-09-13, when channel-steward and
      // librarian-sweep arrived blocked on a reason that begins "The installer
      // exists but lives in the pulse repo". The two lines then contradicted each
      // other, about two schedules that are installed and beating — the machine's
      // own set-up report telling the operator that live, working jobs have
      // nothing installed (task 86bbw9nbj, round 3).
      waiting(`${job.role}: CANNOT DO YET — this provisioner cannot install it.`, job.blocked);
      // ...and whether it is RUNNING, which is a different question and one
      // this line does not answer (task 86bbzzyxb). Four of this machine's
      // owned roles are blocked and beating; without this, the first word the
      // operator reads about them is CANNOT DO YET. The same sentence the
      // provisioner prints, from the same function, so the two surfaces cannot
      // drift apart. Silent when there is nothing to add.
      {
        const beatNote = heartbeat.blockedScheduleBeatNote({
          role: job.role, beat: heartbeat.readBeat({ role: job.role }),
        });
        if (beatNote) note(beatNote);
      }
      if (job.blockedBy) note(`Blocked by ticket ${job.blockedBy}.`);
      continue;
    }
    if (job.manual) {
      pass(`${job.role}: no schedule, on purpose.`, job.why);
      continue;
    }
    const status = sh('bash', [path.join(MAIN_CHECKOUT, job.installer), '--status'], { timeoutMs: 20000 });
    if (!status.ran || !status.ok) {
      unknown(
        `${job.role}: cannot tell whether its schedule is installed.`,
        `${job.installer} --status did not answer (${status.error || 'no output'}).`,
      );
    } else if (rebootTest.parseScheduleStatus(status.text).installed) {
      const { loaded } = rebootTest.parseScheduleStatus(status.text);
      if (loaded) pass(`${job.role}: schedule installed and loaded.`, job.label);
      else fail(`${job.role}: schedule file exists but launchd has not loaded it.`, `${job.installer}`, job.label);
    } else {
      fail(`${job.role}: this machine owns it, but its schedule is not installed here.`, job.installer);
    }
  }

  // WHEN DID EACH OWNED JOB LAST ACTUALLY WORK?
  //
  // "The schedule is installed and loaded" is not the same claim as "the job
  // runs". launchd will happily hold a job whose script exits non-zero every
  // ten minutes, and report nothing. This reads the LOCAL beat stamps that
  // scripts/node_heartbeat.mjs writes on every success — no token, no network,
  // no ClickUp — so it stays runnable on a machine that is having a bad day.
  //
  // The shared, cross-machine view is `npm run heartbeat`, which is the one
  // that can see a machine being switched off. This one can only ever speak
  // for the machine it is standing on, and says so.
  //
  // `blocked` IS NOT A REASON TO SAY NOTHING ABOUT A JOB (task 86bbzzyxb).
  // This loop used to skip every blocked row alongside the manual ones, and
  // the two words look alike until you write out what each one means:
  //
  //   manual  — there is deliberately no schedule, so "when did it last run"
  //             has no answer to give and asking is noise.
  //   blocked — THIS PROVISIONER cannot install its schedule. That is a fact
  //             about scripts/provision_node.sh, and it says nothing at all
  //             about whether the job is running.
  //
  // Those two used to coincide: every blocked row was a job nothing had
  // installed, so skipping them cost nothing. PR #673 ended that. It made
  // `channel-steward` and `librarian-sweep` real beat emitters whose schedules
  // ARE installed — by pulse's own installer, in the other repo, which is
  // precisely why this provisioner cannot touch them — and they hold live local
  // stamps on this machine. `loop-build` and `loop-review` were already in the
  // same position. So four owned jobs with readable beats sitting right here
  // appeared in this section as neither PASS, nor FAIL, nor CANNOT TELL.
  //
  // An omission is worse here than anywhere else in this file, because this
  // section is the token-free, network-free, ClickUp-free view — the one that
  // still answers on a machine having a bad day. A job absent from it reads as
  // a job nobody is watching.
  //
  // So the only question this loop asks is the one it is named after: is there
  // a beat to read? A blocked job WITH stamps is reported on its stamps; a
  // blocked job WITHOUT an emitter falls to the CANNOT TELL below and states
  // its reason, which is honest in the other direction.
  for (const job of owned) {
    if (job.manual) continue;
    if (!heartbeat.BEAT_EMITTERS[job.role]) {
      unknown(
        `${job.role}: cannot tell when it last succeeded on this machine.`,
        heartbeat.NOT_REPORTING_WHY[job.role] || 'No beat emitter is registered for it in lib/nodeHeartbeat.js.',
      );
      continue;
    }
    const beat = heartbeat.readBeat({ role: job.role });
    if (!beat.readable) {
      unknown(`${job.role}: its beat stamp could not be read.`, beat.why, `rm ${beat.file}   # the next successful run rewrites it`);
    } else if (!beat.found) {
      fail(
        `${job.role}: has never recorded a successful run on this machine.`,
        'npm run heartbeat        # the shared roll call, which can see the other machine too',
        'The schedule can be installed and loaded and still never complete a pass. A job that has never '
          + 'succeeded and a job that is working perfectly look identical from the schedule alone.',
      );
    } else {
      // The role's OWN window, not one number for every job (lib/nodeHeartbeat.js
      // -> OVERDUE_AFTER_MS). Asking the same function the roll call asks is the
      // point: two places deciding "overdue" for themselves is two answers that
      // drift quietly. Every role declaring a cadence today runs hourly or
      // oftener, so this returns the same 25 hours it always did and nothing
      // here moves — it is correct in advance of the first slower job.
      const ageMs = Date.now() - Date.parse(beat.beat.at);
      const overdueAfterMs = heartbeat.overdueAfterFor(job.role);
      const stale = ageMs > overdueAfterMs;
      const line = `${job.role}: last succeeded here ${heartbeat.ageText(ageMs)} (${beat.beat.at}).`;
      if (stale) {
        fail(
          line,
          'npm run heartbeat',
          `Older than this system treats as alive for this job (overdue after ${heartbeat.ageText(overdueAfterMs)}). `
            + 'Something has stopped firing.',
        );
      } else {
        pass(line);
      }
    }
  }

  // The mirror image, and the one nobody thinks to check: a schedule still
  // installed on a machine that no longer owns the job. It is harmless today
  // — every job re-checks ownership at run time and exits 0 on the wrong
  // machine — but a job waking every ten minutes to decide it is not its
  // business is a thing worth knowing about.
  for (const [role, spec] of Object.entries(provision.JOB_SCHEDULES)) {
    if (!spec.installer) continue;
    if (nodeRoles.roleOwner(role) === node.name) continue;
    const status = sh('bash', [path.join(MAIN_CHECKOUT, spec.installer), '--status'], { timeoutMs: 20000 });
    if (status.ok && rebootTest.parseScheduleStatus(status.text).installed) {
      fail(
        `${role} is installed here, but ${nodeRoles.roleOwner(role)} owns it.`,
        `${spec.installer} --uninstall`,
        'Harmless — it checks ownership at run time and exits — but a leftover schedule is how a cutover ends up half-done in both directions.',
      );
    }
  }
}

// --- 6. the reboot test -----------------------------------------------------
// Doctrine (vault `doctrine/NODES.md` §5, principle P5) asks for one more thing
// than the section above: not "is the schedule installed" but "did the roles
// come back after this machine last restarted". Those are different questions,
// and on an always-on box with FileVault the gap between them is where the
// silence lives — scheduled jobs are USER jobs, so a 3am power blip leaves the
// Mac at a login screen with everything stopped and nothing reporting it.
//
// This section only READS. `npm run node:verify` is what confirms, and it is a
// separate program so that the promise at the top of this file — installs
// nothing, starts nothing, writes nothing — stays true.

heading('REBOOT TEST — have this machine\'s roles been confirmed since it restarted?');

{
  const bootProbe = sh('sysctl', ['-n', 'kern.boottime']);
  const boot = bootProbe.ok
    ? rebootTest.parseBootTime(bootProbe.text)
    : { ok: false, why: bootProbe.ran ? `sysctl failed: ${bootProbe.error}` : 'sysctl is not on this shell\'s PATH' };

  const stored = rebootTest.readVerification();
  // Both inputs are named rather than defaulted, and both used to be missing.
  //
  // `node` was `knownNode ? node.name : null`, and `null` did not merely skip
  // the identity question — it disarmed the copied-record guard inside
  // `rebootTestReport` and let an unidentified machine reach a PASS. The
  // library now refuses a nameless node outright, which is why this can pass
  // the name straight through.
  //
  // `owned` is the standard the record is graded against. Without it the
  // record graded itself, so three recorded roles on a Mini owning six printed
  // "All 3 owned roles came back". `schedulesForNode` is only meaningful for a
  // machine this system recognises, so an unknown node passes nothing and gets
  // the library's refusal.
  const verdict = rebootTest.rebootTestReport({
    boot: boot.ok ? boot : { why: boot.why },
    stored,
    node: knownNode ? node.name : null,
    owned: knownNode ? provision.schedulesForNode(node.name) : null,
  });

  if (verdict.state === 'pass') pass(verdict.headline, verdict.why);
  else if (verdict.state === 'fail') fail(verdict.headline, verdict.fix, verdict.why);
  else unknown(verdict.headline, verdict.why, verdict.fix);

  // The half this machine structurally cannot answer, said out loud rather
  // than left as an absence. A Mac sitting at a login screen cannot report on
  // itself, so "confirm from another machine" is the heartbeat's job (Slice E)
  // and it already runs from the machine that does NOT own the job.
  note('The cross-machine half of this test is `npm run heartbeat`, which is run by whichever machine is awake — '
    + 'including the one that does not own the job. A machine that cannot log in cannot report on itself.');
}

heading('DISK — is there room above Reel Spinner\'s floor?');

// SC-989. The Mini lost 2 to 3 GB an hour on 2026-12-11 and Dane found out only
// when a recording was refused. This is the same floor and the same reading the
// studio worker and `npm run disk-keeper` use (workers/studio/ingest.js).
const diskWatched = knownNode && provision.schedulesForNode(node.name).some((r) => r.role === 'disk-keeper' || r.role === 'studio-worker');
if (!knownNode) {
  unknown('Free disk space against the floor.', 'This machine is not identified, so it cannot be said whether Reel Spinner\'s floor applies here.');
} else if (!diskWatched) {
  note(`Skipped: ${node.name || 'this machine'} runs neither the studio worker nor disk-keeper, so Reel Spinner's floor does not apply here.`);
} else {
  const floor = resolveDiskFloorBytes();
  const free = floor.ok ? freeBytesFor(process.env.STUDIO_CACHE_DIR || path.join(os.homedir(), 'Studio', 'cache')) : null;
  if (!floor.ok) {
    unknown('Free disk space against the floor.', floor.error);
  } else if (!free.ok) {
    unknown('Free disk space against the floor.', String(free.error?.message || free.error));
  } else {
    const gbText = (n) => (n / diskTicket.GIB).toFixed(1);
    const line = `${gbText(free.value)} GB free, floor ${gbText(floor.value)} GB`;
    const state = diskTicket.diskState({ freeBytes: free.value, floorBytes: floor.value });
    if (state === 'PASS') pass(line);
    else if (state === 'WARN') waiting(`${line} — close to the floor`, 'Above the floor, but inside the margin where `npm run disk-keeper` starts thinning snapshots.');
    else fail(line, 'Run `npm run disk-keeper`; the "Mac Mini disk space" ticket names what is taking the space.');
  }
}

// --- 7. is there a copy of this machine anywhere else? -----------------------

heading('BACKUP — would anything survive this machine dying?');

// WHY THIS SECTION EXISTS (ticket 86bc1c1zb)
// Every section above asks whether this machine works. None of them asks the
// question that matters on the one morning they all answer FAIL at once, and
// on 2026-09-15 the answer for the Mac Mini was "nothing" — no Time Machine
// destination had ever been configured on the machine running the bus relay,
// both loop lanes, the pulse, the weekly report and two Pulse pipelines.
//
// This READS ONLY, like the rest of this file. `npm run backup:node` is what
// takes one, and the separation is the same one node:verify has: a report that
// quietly did the thing it was reporting on could not be trusted to report.
{
  let stamp = null;
  try {
    stamp = JSON.parse(fs.readFileSync(nodeBackup.backupStampFile(os.homedir()), 'utf8'));
  } catch (_) {
    stamp = null;
  }
  const report = nodeBackup.freshnessReport({ stamp, node: node.name });
  if (report.state === 'FRESH') {
    pass(`Backed up to ${stamp.repo || nodeBackup.BACKUP_REPO}.`, report.text);
  } else if (report.state === 'NEVER') {
    // NEVER is a FAIL, not a CANNOT TELL. The reading was taken and it was
    // definite: there is no copy of this machine anywhere.
    fail('This machine has never been backed up.', report.fix, report.text);
  } else if (report.state === 'STALE') {
    fail('The backup of this machine has gone stale.', report.fix, report.text);
  } else {
    unknown('Whether this machine is backed up.', report.text, report.fix);
  }

  // The gap this section cannot close, said out loud rather than left as an
  // absence — the same discipline the reboot test uses two sections up. A
  // machine that is switched off cannot report that its own backup stopped,
  // which is precisely the case a backup exists for.
  note('This only reads the stamp on THIS machine. A machine that is off reports nothing at all, '
    + `so the cross-machine answer is the commit history of ${nodeBackup.BACKUP_REPO}.`);
  note('What a backup deliberately does NOT contain is every credential (docs/DOCTRINE.md \u00a74.1). '
    + 'The rebuild route, end to end, is docs/NODE_RECOVERY.md.');
}

// --- 8. whole-disk backups: when did Time Machine last FINISH one? -----------

heading('TIME MACHINE — when did a whole-disk backup last actually finish?');

// WHY (ticket 86bbvr110). The section above is the few files only a node has.
// This is the rest of the disk, and on the MacBook the last completed Time
// Machine backup was 2024-11-15 while every surface said backups were ON for
// twenty-two months. The verdict and all of its reasoning live in
// lib/nodeTimeMachine.js; this only gathers the text and prints the answer.
//
// It is the one section that looks beyond this machine, because the machine
// it most needs to see is a laptop that is often shut — so the Mini asks it
// over ssh, through the same executor and the same inventory routes the
// stranded sweep uses. A laptop that does not answer is CANNOT TELL, never
// FAIL: asleep is not evidence of anything.
{
  const run = (cmd, args, timeoutMs) => {
    try {
      return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (error) {
      return {
        ok: false,
        missing: error?.code === 'ENOENT',
        timedOut: remoteProbe.isTimeout(error),
        code: typeof error?.status === 'number' ? error.status : null,
      };
    }
  };
  const hereId = knownNode ? node.name : null;
  const exec = remoteProbe.createExecutor({ run, hereId });

  let routes = { known: false, machines: [] };
  try {
    routes = sshRoutedMachines(fs.readFileSync(path.join(HERE, 'docs', 'ecosystem', 'inventory.yaml'), 'utf8'));
  } catch (_) {
    // Unreadable inventory: every expected machine is tried, and an ssh
    // failure becomes an honest CANNOT TELL.
  }

  const machines = [hereId, ...Object.keys(timeMachine.TIME_MACHINE_NODES).filter((m) => m !== hereId)];
  for (const machine of machines) {
    const expected = Boolean(machine && timeMachine.TIME_MACHINE_NODES[machine]);
    const isHere = machine === hereId;
    const probe = !isHere && routes.known && !routes.machines.includes(machine)
      ? { ran: false, why: 'no ssh route to it is declared in docs/ecosystem/inventory.yaml, so it cannot be asked from here.' }
      : exec.shell(machine, timeMachine.PROBE_COMMAND, 30000);
    const report = timeMachine.timeMachineReport({ machine: machine || 'this machine', probe, expected });
    if (report.state === 'PASS') pass(report.headline, report.why);
    else if (report.state === 'FAIL') fail(report.headline, report.fix, report.why);
    else if (report.state === 'NOT EXPECTED') note(report.headline);
    else unknown(report.headline, report.why, report.fix);
  }
  note(`Graded on the age of the last COMPLETED backup (over ${Math.round(timeMachine.STALE_AFTER_MS / 86400000)} days is a FAIL). `
    + 'A drive that is simply unplugged is fine inside that window; "backups are on" in System Settings is not evidence of one.');
}

// --- 9. the steps that are Dane's -------------------------------------------

heading("WAITING ON DANE — steps no script may perform");

// These are not failures. They are the secrets boundary, stated out loud so
// that "the script did not do it" never reads as "the script forgot".
const unresolvedSecrets = [];
if (!gitReach.ok && !ghAuth.ok) unresolvedSecrets.push('gh-login');
if (dopplerProject.ran && (!dopplerProject.ok || !dopplerProject.text)) unresolvedSecrets.push('doppler-scope');

const dopplerMe = sh('doppler', ['me', '--json'], { timeoutMs: 15000 });
if (dopplerMe.ran && !dopplerMe.ok) unresolvedSecrets.push('doppler-login');

if (unresolvedSecrets.length === 0) {
  note('Nothing. Every credentialed step this can see is already done.');
} else {
  for (const id of unresolvedSecrets) {
    const step = provision.SECRET_STEPS.find((s) => s.id === id);
    if (step) out.push(...provision.promptBlock(step).split('\n').map((l) => `  ${l}`), '');
  }
}

// --- verdict ----------------------------------------------------------------

out.push('');
if (failures === 0 && cannotTell === 0) {
  out.push(bold(green('This machine is a valid node.')));
} else if (failures === 0) {
  out.push(bold(yellow(`No failures, but ${cannotTell} thing${cannotTell === 1 ? '' : 's'} could not be checked.`)));
  out.push(dim('Read the ???? lines. An unchecked thing is not a working thing.'));
} else {
  out.push(bold(red(`${failures} thing${failures === 1 ? '' : 's'} to fix${cannotTell ? `, and ${cannotTell} that could not be checked` : ''}.`)));
  out.push(dim('Work down the → lines. `npm run provision:node` fixes the ones a script is allowed to fix.'));
}
out.push('');

console.log(out.join('\n'));
process.exit(failures > 0 ? 1 : 0);
