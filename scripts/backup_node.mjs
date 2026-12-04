#!/usr/bin/env node
/**
 * scripts/backup_node.mjs — capture what would die with this machine.
 *
 *   npm run backup:node -- --dry-run     say exactly what it would take, write nothing
 *   npm run backup:node                  take it and push it
 *   npm run backup:node -- --scheduled   the throttled shape, for the relay's wake
 *   npm run backup:node -- --local-only  stage it and stop, without pushing
 *
 * WHAT IT IS, IN ONE SENTENCE
 * It copies the short list in lib/nodeBackup.js — the things that exist on one
 * disk and nowhere else — into a private GitHub repo, one folder per machine,
 * with a manifest saying what it got and what it did not.
 *
 * WHAT IT IS NOT
 * A disk image. Almost everything on a node is derived (repos from GitHub,
 * secrets from Doppler, data from Supabase, toolchain from `provision:node`),
 * and backing up derived state is how a backup becomes too big to check. The
 * argument for each item is in the inventory, next to the item.
 *
 * THE RULE THIS FILE IS BUILT AROUND
 * A backup that silently omits something is worse than one that fails, because
 * it looks complete. So every item ends up in exactly one of two lists —
 * captured, or skipped-with-a-reason — and both are printed and both go in the
 * manifest. There is no third path where an item quietly does not appear.
 *
 * IT NEVER LEAVES ITS STAGING COPY BEHIND (SC-949)
 * The backup is staged in the temp folder first. That copy is removed on every
 * way out of this script — success, nothing changed, a failed clone, commit or
 * push, an exception — and a run that was killed outright is cleaned up by the
 * next one. Only --local-only keeps it, because showing it is the point. And a
 * backup that would leave the disk under lib/nodeBackup.js's MIN_FREE_BYTES does
 * not start. On 12/1 a push failing overnight left 58 copies (34 GB) and filled
 * the Mini's disk, which took the tracker down.
 *
 * A FAILED PUSH SAYS WHY, AND BACKS OFF (SC-950)
 * git's own error is kept and turned into a plain reason (too large, cannot
 * sign in, cannot reach GitHub, rejected). The failure is recorded beside the
 * success stamp, and a --scheduled run waits 1h, 2h, 4h, then 6h between tries
 * instead of retrying on every ten-minute wake. After three failures in a row —
 * or at once, when the disk is too full to start — one alarm goes to the bus
 * (scripts/report_job_failure.mjs, throttled to once per 6h); the next good
 * push clears both. A run started by hand always tries.
 *
 * TEST SEAMS (SC-953) — all do nothing when unset, so production is unchanged
 *   BACKUP_REMOTE              the git address to clone and push to, instead of
 *                              the GitHub repo. HOME and TMPDIR are honoured too.
 *   BACKUP_NO_MACHINE_PROBES=1 skip the two steps that look at the real machine
 *                              (the branch sweep, which runs `git fetch` on real
 *                              checkouts, and the machine report). They are
 *                              named as skipped, never silently dropped.
 *   scripts/builder/backupNodeExits.test.js uses these to run this script for
 *   real and prove no failed run leaves its staging folder behind.
 *
 * EXIT CODES, the harness convention (docs/DOCTRINE.md §5.33):
 *   0  a backup was taken (or, with --scheduled, was correctly not due)
 *   1  something the inventory requires could not be captured, or the disk
 *      had too little room to take a backup at all
 *   2  no reading could be taken at all — unidentified machine, no gh, no repo
 */

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const nodeBackup = require(path.join(ROOT, 'lib', 'nodeBackup.js'));
const nodeRoles = require(path.join(ROOT, 'lib', 'nodeRoles.js'));
const nodeProvision = require(path.join(ROOT, 'lib', 'nodeProvision.js'));
const nodeHeartbeat = require(path.join(ROOT, 'lib', 'nodeHeartbeat.js'));

// The job name the bus alarm is filed under, and so the name of its 6-hour
// suppression stamp (`failed-<job>.stamp`, written by report_job_failure.mjs).
const ALARM_JOB = 'node-backup';

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const SCHEDULED = argv.includes('--scheduled');
const LOCAL_ONLY = argv.includes('--local-only');
const HOME = os.homedir();
const NO_MACHINE_PROBES = process.env.BACKUP_NO_MACHINE_PROBES === '1';

const out = [];
const say = (s = '') => out.push(s);
const flush = () => { console.log(out.join('\n')); out.length = 0; };

// ---------------------------------------------------------------------------
// Small shell helpers. Every one of them answers `null` rather than throwing:
// this script's whole job is to report what it could and could not do, so a
// command that is missing has to become a line in the manifest, not a stack
// trace that takes the other twelve items down with it.
// ---------------------------------------------------------------------------

function run(cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: opts.timeoutMs || 120000,
      cwd: opts.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' },
    });
  } catch (err) {
    // A NON-ZERO EXIT IS NOT AN EMPTY ANSWER for a command whose job is to
    // report. `doctor:node` exits 1 whenever it finds a FAIL, which is the
    // reading most worth keeping — and the first version of this helper threw
    // it away and wrote "(could not be read on this machine)" into the
    // machine report, on a machine where it had in fact run perfectly and
    // found something. A backup that records "no answer" where the answer was
    // "this is broken" is the failure this whole file is written against.
    if (opts.keepOutputOnFailure && err && typeof err.stdout === 'string' && err.stdout.trim()) {
      return err.stdout;
    }
    return null;
  }
}

/**
 * `run` for the commands whose FAILURE is the reading: it keeps git's stderr
 * instead of discarding it. The push used to go through `run`, so on 11/30 the
 * only thing a failed push ever said was "has not left this machine" — while
 * git was saying, in plain English, that one file was over GitHub's limit.
 */
function runCapture(cmd, args, opts = {}) {
  try {
    const stdout = execFileSync(cmd, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: opts.timeoutMs || 120000,
      cwd: opts.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' },
    });
    return { ok: true, stdout, stderr: '', timedOut: false };
  } catch (err) {
    const str = (v) => (typeof v === 'string' ? v : (v ? String(v) : ''));
    return {
      ok: false,
      stdout: str(err && err.stdout),
      stderr: str(err && err.stderr) || str(err && err.message),
      // Only node's own timeout counts. A SIGTERM from anything else (a
      // shutdown, launchd stopping the job) is not "GitHub was too slow".
      timedOut: Boolean(err && err.code === 'ETIMEDOUT'),
    };
  }
}

/**
 * Hand one alarm to the bus reporter. Through npm, because the reporter needs
 * the tracker token Doppler supplies (scripts/run_weekly_report.sh explains).
 * The reporter throttles itself to one post per 6 hours and always exits 0;
 * if it cannot even be started, that is said here rather than swallowed.
 */
function raiseAlarm(reason) {
  if (DRY) return;
  // git's output is quoted into the reason, and the bus is a shared surface.
  const safe = nodeBackup.scanForSecrets(reason).length
    ? 'the backup failed, and the reason was held back because it looked like it contained a credential — read the relay log on this machine'
    : reason;
  flush();
  try {
    execFileSync('npm', ['run', '--silent', 'report:failure', '--', '--job', ALARM_JOB, '--reason', safe], {
      cwd: ROOT,
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: 120000,
    });
  } catch (err) {
    say(`NOTE: could not hand the alarm to the bus reporter (${err.code || err.message}), so nobody was told.`);
  }
}

function alarmStampFile() {
  return path.join(nodeHeartbeat.heartbeatDir(HOME), `failed-${ALARM_JOB}.stamp`);
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch (_) { return false; }
}

function walkFiles(dir, { maxAgeDays = null, skipEntries = [], now = Date.now() } = {}) {
  const files = [];
  const cutoff = maxAgeDays ? now - maxAgeDays * 86400000 : null;
  const visit = (d, rel) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (skipEntries.includes(e.name)) continue;
      // node_modules and .git inside a captured folder would multiply the
      // archive by a thousand and add nothing: both are fully derived.
      if (e.name === 'node_modules' || e.name === '.git' || e.name === '.DS_Store') continue;
      const full = path.join(d, e.name);
      const r = rel ? path.posix.join(rel, e.name) : e.name;
      if (e.isDirectory()) { visit(full, r); continue; }
      if (!e.isFile()) continue;           // sockets and symlinks are not state
      let st;
      try { st = fs.statSync(full); } catch (_) { continue; }
      if (cutoff && st.mtimeMs < cutoff) continue;
      files.push({ from: full, rel: r, bytes: st.size });
    }
  };
  visit(dir, '');
  return files;
}

/**
 * Copy a file into the staging area, scanning it first when the inventory says
 * to. A file that trips the scan is NOT copied and IS named — the whole value
 * of the scan is in the naming; silently dropping it would leave somebody
 * restoring a machine without a shell config and no idea why.
 */
function stageFile({ from, to, scan, tailBytes }) {
  fs.mkdirSync(path.dirname(to), { recursive: true });

  // A file that is going to be TAILED has to be read anyway, so the tail and
  // the scan share the one read rather than each doing their own.
  //
  // A file over the tail limit is read FROM ITS END ONLY (SC-950). It used to
  // be read whole and cut afterwards — and a file past ~512 MB is longer than
  // the longest string node allows, so the read threw, the tail step was
  // skipped without a word, and the code fell through to copying the file
  // whole. That is how a 560 MB log reached the backup repo and every push
  // after it was refused by GitHub's 100 MB limit.
  const tailing = Number.isFinite(tailBytes) && tailBytes > 0;
  const needsText = Boolean(scan) || tailing;
  let text = null;
  let originalBytes = null;
  let readError = null;
  if (needsText) {
    try {
      // Size and read come from ONE open handle, so a log rotated between the
      // two still reads its own end rather than an empty slice of a new file.
      const fd = fs.openSync(from, 'r');
      try {
        const size = fs.fstatSync(fd).size;
        originalBytes = size;
        if (tailing && size > tailBytes) {
          const buf = Buffer.alloc(tailBytes);
          const got = fs.readSync(fd, buf, 0, tailBytes, size - tailBytes);
          text = buf.subarray(0, got).toString('utf8');
        } else {
          text = fs.readFileSync(fd, 'utf8');
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      text = null;
      readError = err;
    }
  }

  // A file that had to be scanned or cut and could not be read is NOT copied
  // whole as a fallback: unscanned, it might carry a credential; uncut, it can
  // be too big for GitHub to take at all. It is named instead.
  if (needsText && text === null) {
    const why = readError ? (readError.code || readError.message) : 'unknown reason';
    return { ok: false, why: `could not be read (${why}), so it was not copied — it ${tailing ? 'had to be cut to its recent end' : 'had to be checked for credentials'} first` };
  }

  if (scan && text !== null) {
    const hits = nodeBackup.scanForSecrets(text);
    if (hits.length) {
      return { ok: false, why: `held back — it looks like it contains ${hits.map((h) => h.name).join(' and ')}` };
    }
  }

  if (Number.isFinite(tailBytes) && tailBytes > 0 && text !== null) {
    const tail = nodeBackup.tailWithNotice(text, tailBytes, { name: path.basename(from), originalBytes });
    try {
      fs.writeFileSync(to, tail.text);
      return { ok: true, bytes: fs.statSync(to).size, truncated: tail.truncated, originalBytes: tail.originalBytes };
    } catch (err) {
      return { ok: false, why: `could not be written (${err.code || err.message})` };
    }
  }

  try {
    fs.copyFileSync(from, to);
    return { ok: true, bytes: fs.statSync(to).size };
  } catch (err) {
    return { ok: false, why: `could not be copied (${err.code || err.message})` };
  }
}

// ---------------------------------------------------------------------------
// Identity. An unidentified machine gets no backup and no pass — the same
// refusal lib/nodeRoles.js gives an unknown machine asking to run a job, and
// for the same reason: whatever this folder is, it is not this machine's.
// ---------------------------------------------------------------------------

const node = nodeRoles.thisNode();
if (!nodeRoles.isKnownNode(node.name)) {
  say(`CANNOT TAKE A READING — this machine calls itself "${node.name}" (from its ${node.source}),`);
  say('which is not a node this system knows. A backup filed under a name nothing recognises');
  say('would be a backup nobody could find on the day it is needed.');
  say('');
  say(`  Fix:  echo ${nodeRoles.KNOWN_NODES.join('|')} > ${node.file}`);
  flush();
  process.exit(2);
}
if (node.source === 'hostname') {
  say(`NOTE: this machine has no ~/.alphire-node file, so "${node.name}" is a GUESS from its`);
  say('hostname. Renaming the Mac would change it, and the backup would start filing itself');
  say('under a different name with nothing saying so. Writing the file is one line.');
  say('');
}

// ---------------------------------------------------------------------------
// Copies an earlier run left behind. Done on EVERY wake, before the throttle,
// so a run that was killed mid-backup (where no cleanup of ours can run) costs
// the disk at most ten minutes rather than a day.
// ---------------------------------------------------------------------------

{
  const tmp = os.tmpdir();
  let entries = [];
  try {
    entries = fs.readdirSync(tmp, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(nodeBackup.STAGING_PREFIX))
      .map((e) => {
        try { return { name: e.name, mtimeMs: fs.statSync(path.join(tmp, e.name)).mtimeMs }; } catch (_) { return null; }
      })
      .filter(Boolean);
  } catch (err) {
    say(`NOTE: could not look in the temp folder for copies an earlier backup left behind (${err.code || err.message}).`);
  }
  const leftovers = nodeBackup.leftoverStagingFolders(entries);
  if (leftovers.length) {
    let freed = 0;
    let removed = 0;
    const failed = [];
    for (const l of leftovers) {
      const full = path.join(tmp, l.name);
      const bytes = walkFiles(full).reduce((n, f) => n + f.bytes, 0);
      if (DRY) { removed += 1; freed += bytes; continue; }
      try {
        fs.rmSync(full, { recursive: true, force: true });
        removed += 1;
        freed += bytes;
      } catch (err) {
        failed.push(`${l.name} (${err.code || err.message})`);
      }
    }
    say(`${DRY ? 'Would remove' : 'Removed'} ${removed} staging folder${removed === 1 ? '' : 's'} an earlier backup left in the temp folder`
      + ` — ${nodeBackup.humanBytes(freed)} ${DRY ? 'would come' : 'came'} back.`);
    if (failed.length) say(`COULD NOT REMOVE ${failed.length} of them: ${failed.join(', ')}`);
  }
}

// ---------------------------------------------------------------------------
// The throttle. --scheduled means "a clock fired", which is not the same claim
// as "a backup is due"; the relay wakes every ten minutes and a backup is a
// daily thing. The stamp is what decides, not the clock.
// ---------------------------------------------------------------------------

const stampFile = nodeBackup.backupStampFile(HOME);
let lastStamp = null;
try { lastStamp = JSON.parse(fs.readFileSync(stampFile, 'utf8')); } catch (_) { lastStamp = null; }

// The failed-push record (SC-950): its own file, so a failure can never be
// read as a success. Absent means the last push that was tried worked.
const failureFile = nodeBackup.pushFailureFile(HOME);
let lastFailure = null;
try { lastFailure = JSON.parse(fs.readFileSync(failureFile, 'utf8')); } catch (_) { lastFailure = null; }

if (SCHEDULED) {
  const due = nodeBackup.backupDue({ lastAt: lastStamp && lastStamp.at, failure: lastFailure });
  if (!due.due) {
    say(`backup:node — not due: ${due.why}.`);
    flush();
    process.exit(0);
  }
  say(`backup:node — due: ${due.why}.`);
}

say(`Backing up "${node.name}"${DRY ? ' — DRY RUN, nothing will be written or pushed' : ''}.`);
say('');

// ---------------------------------------------------------------------------
// Room on the disk. Checked before anything is staged: a backup that fills the
// disk takes down everything else on the machine with it (12/1, SC-949), and a
// machine that low needs somebody looking at it more than it needs a backup.
// Both the temp folder and the backup clone are measured; the tighter one wins.
// ---------------------------------------------------------------------------

{
  const freeOn = (p) => {
    try { const st = fs.statfsSync(p); return Number(st.bavail) * Number(st.bsize); } catch (_) { return null; }
  };
  const readings = [freeOn(os.tmpdir()), freeOn(HOME)].filter((n) => Number.isFinite(n));
  const freeBytes = readings.length ? Math.min(...readings) : null;
  const room = nodeBackup.diskRoomVerdict({
    freeBytes,
    lastBackupBytes: lastStamp && Number.isFinite(lastStamp.bytes) ? lastStamp.bytes : null,
    marginBytes: nodeBackup.minFreeBytesFromEnv(process.env),
  });
  if (room.ok === false) {
    say(`SKIPPED — not enough free disk: ${room.why}.`);
    say('Nothing was staged and no stamp was written, so the next wake will check again.');
    say('Free some space on this machine (the loops\' logs in ~/loop-logs are the usual culprit).');
    // The relay runs this with `|| true`, so an exit code alone reaches nobody
    // (SC-949 review). A disk this low needs somebody, so the bus hears now.
    raiseAlarm(`skipped — not enough free disk: ${room.why}. Nothing was backed up; free some space on this machine.`);
    flush();
    process.exit(1);
  }
  if (room.ok === null) {
    say(`NOTE: ${room.why}, so this run cannot promise it will leave ${nodeBackup.humanBytes(room.marginBytes)} free. Carrying on.`);
  } else {
    say(`Disk: ${room.why}.`);
  }
}

// ---------------------------------------------------------------------------
// Staging. The copy is removed on every way out (the 'exit' handler below),
// except --local-only, which exists to show it.
// ---------------------------------------------------------------------------

const stage = DRY
  ? null
  : fs.mkdtempSync(path.join(os.tmpdir(), nodeBackup.STAGING_PREFIX));
let keepStage = false;

if (stage) {
  process.on('exit', () => {
    if (keepStage) return;
    try { fs.rmSync(stage, { recursive: true, force: true }); } catch (_) { /* the next run's sweep gets it */ }
  });
  // A signal skips 'exit' unless it is turned into one; launchd stops a job
  // with SIGTERM.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => { flush(); process.exit(1); });
  }
}

const captured = [];
const skipped = [];
const notes = [];
let totalBytes = 0;
let hardFailure = false;

function record(item, files, bytes) {
  captured.push({ id: item.id, title: item.title, files, bytes });
  if (Number.isFinite(bytes)) totalBytes += bytes;
  say(`  captured  ${item.title} — ${files} file${files === 1 ? '' : 's'}, ${nodeBackup.humanBytes(bytes)}`);
}

function skip(item, why, { fatal = false } = {}) {
  skipped.push({ id: item.id, title: item.title, why });
  say(`  SKIPPED   ${item.title} — ${why}`);
  if (fatal) hardFailure = true;
}

// --- the file-shaped items --------------------------------------------------

for (const item of nodeBackup.CAPTURE) {
  if (item.kind === 'derived') continue;         // handled below, they need work

  const dest = stage ? path.join(stage, 'files', item.id) : null;
  let sources = [];

  if (item.kind === 'file') {
    const p = item.at(HOME);
    if (!exists(p)) { skip(item, `not present at ${p.replace(HOME, '~')}`, { fatal: !item.optional }); continue; }
    sources = [{ from: p, rel: path.basename(p), bytes: fs.statSync(p).size }];
  } else if (item.kind === 'files') {
    for (const p of item.at(HOME)) {
      if (exists(p)) sources.push({ from: p, rel: path.basename(p), bytes: fs.statSync(p).size });
    }
    if (!sources.length) { skip(item, 'none of these files are present on this machine', { fatal: !item.optional }); continue; }
  } else if (item.kind === 'dir') {
    const d = item.at(HOME);
    if (!exists(d)) { skip(item, `not present at ${d.replace(HOME, '~')}`, { fatal: !item.optional }); continue; }
    sources = walkFiles(d, { maxAgeDays: item.maxAgeDays, skipEntries: item.skipEntries || [] });
    if (!sources.length) {
      skip(item, item.maxAgeDays
        ? `nothing in ${d.replace(HOME, '~')} has changed in the last ${item.maxAgeDays} days`
        : `${d.replace(HOME, '~')} is empty`);
      continue;
    }
  } else if (item.kind === 'glob') {
    const d = item.at(HOME);
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { entries = []; }
    for (const e of entries) {
      if (!e.isFile() || !item.match.test(e.name)) continue;
      const full = path.join(d, e.name);
      sources.push({ from: full, rel: e.name, bytes: fs.statSync(full).size });
    }
    if (!sources.length) { skip(item, `nothing in ${d.replace(HOME, '~')} is ${item.matchText}`, { fatal: !item.optional }); continue; }
  } else if (item.kind === 'claude-memory') {
    // The folder NAME is derived from a checkout's absolute path, so it differs
    // on every machine and cannot be copied across by hand — the mistake the
    // old provisioning document made. Each memory folder is therefore stored
    // under the CHECKOUT PATH it belongs to, and the restore side re-derives
    // the name from the new machine's own path.
    const projects = item.at(HOME);
    let dirs = [];
    try { dirs = fs.readdirSync(projects, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (_) { dirs = []; }
    for (const d of dirs) {
      const mem = path.join(projects, d.name, 'memory');
      if (!exists(mem)) continue;
      for (const f of walkFiles(mem)) {
        sources.push({ from: f.from, rel: path.posix.join(d.name, f.rel), bytes: f.bytes });
      }
    }
    if (!sources.length) { skip(item, 'no agent memory folders on this machine have any content yet'); continue; }
  }

  if (DRY) {
    // Predict the tail rather than the file, or the dry run advertises a size
    // the real run will never write — and the whole point of a dry run is that
    // it is a faithful description of what is about to happen.
    const cap = Number.isFinite(item.tailBytes) && item.tailBytes > 0 ? item.tailBytes : Infinity;
    const bytes = sources.reduce((n, s) => n + Math.min(s.bytes, cap), 0);
    record(item, sources.length, bytes);
    continue;
  }

  let files = 0;
  let bytes = 0;
  const heldBack = [];
  let truncatedCount = 0;
  for (const s of sources) {
    const res = stageFile({ from: s.from, to: path.join(dest, s.rel), scan: item.scanForSecrets, tailBytes: item.tailBytes });
    if (res.ok) {
      files += 1;
      bytes += res.bytes;
      if (res.truncated) {
        truncatedCount += 1;
        notes.push(`${item.title}: ${s.rel} was ${nodeBackup.humanBytes(res.originalBytes)} and only its last `
          + `${nodeBackup.humanBytes(item.tailBytes)} was kept. The file says so at the top.`);
      }
    } else heldBack.push(`${s.rel} ${res.why}`);
  }
  if (truncatedCount) {
    say(`  note      ${truncatedCount} large log file(s) captured as their recent tail — see the manifest.`);
  }
  for (const h of heldBack) notes.push(`${item.title}: ${h}`);
  if (!files) skip(item, heldBack.length ? heldBack.join('; ') : 'every file in it could not be read', { fatal: !item.optional });
  else record(item, files, bytes);
}

// --- the commits that exist on one disk -------------------------------------
//
// The item this whole feature was really written for. A branch whose commits
// are all reachable from some origin ref is safe on GitHub and is skipped, and
// SAID to be skipped — otherwise "no bundles" is ambiguous between "nothing at
// risk" and "the sweep did not run".

const gitBundles = [];
{
  const item = nodeBackup.CAPTURE.find((c) => c.id === 'git-bundles');
  const homes = new Set();
  for (const repo of nodeProvision.requiredRepos()) {
    if (exists(path.join(repo.home, '.git'))) homes.add(repo.home);
    const elsewhere = nodeProvision.findRepoElsewhere(repo.name, repo.home, HOME);
    if (elsewhere) homes.add(elsewhere);
  }
  if (NO_MACHINE_PROBES) {
    skip(item, 'BACKUP_NO_MACHINE_PROBES is set, so the branch sweep did not run');
  } else if (!homes.size) {
    skip(item, 'no checkouts were found on this machine, so nothing could be swept');
  } else {
    let files = 0;
    let bytes = 0;
    let safe = 0;
    for (const home of homes) {
      const repoName = path.basename(home);
      // Fetch first, so "not on origin" is measured against what GitHub has NOW
      // rather than against whatever this machine last heard. A stale answer
      // here bundles work that is already safe, which is only waste — but it
      // also MISSES nothing, so a failed fetch is a note, not a failure.
      if (run('git', ['-C', home, 'fetch', '--quiet', 'origin'], { timeoutMs: 60000 }) === null) {
        notes.push(`${repoName}: could not reach GitHub to check which branches are already pushed, so this sweep measured against the last known state of origin.`);
      }
      const branches = (run('git', ['-C', home, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/']) || '')
        .split('\n').map((s) => s.trim()).filter(Boolean);
      for (const branch of branches) {
        const countRaw = run('git', ['-C', home, 'rev-list', '--count', branch, '--not', '--remotes=origin']);
        const commits = countRaw === null ? null : Number(countRaw.trim());
        if (commits === null) { notes.push(`${repoName}/${branch}: could not be measured, so it is not known whether its commits are on GitHub.`); continue; }
        if (commits === 0) { safe += 1; continue; }
        if (DRY) {
          gitBundles.push({ repo: repoName, branch, commits });
          files += 1;
          bytes = null;          // a dry run writes no bundle, so it has no size to report
          continue;
        }
        const safeName = `${repoName}__${branch.replace(/[^A-Za-z0-9._-]/g, '_')}.bundle`;
        const dest = path.join(stage, 'files', 'git-bundles', safeName);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        // A THIN bundle: it carries only the commits origin does not have, and
        // names the rest as prerequisites. A full one would be hundreds of
        // megabytes of history GitHub already holds.
        const made = run('git', ['-C', home, 'bundle', 'create', dest, branch, '--not', '--remotes=origin'], { timeoutMs: 180000 });
        if (made === null || !exists(dest)) {
          notes.push(`${repoName}/${branch}: has ${commits} commit(s) not on GitHub and the bundle could NOT be written. This work is still on one disk only.`);
          hardFailure = true;
          continue;
        }
        const sz = fs.statSync(dest).size;
        gitBundles.push({ repo: repoName, branch, commits });
        files += 1;
        bytes += sz;
      }
    }
    notes.push(`Branch sweep: ${safe} branch(es) were already fully on GitHub and needed no bundle.`);
    if (files) record(item, files, bytes);
    else skip(item, `every branch across ${homes.size} checkout(s) is already fully pushed to GitHub — there is nothing at risk on this disk`);
  }
}

// --- the description of the machine itself ----------------------------------

if (NO_MACHINE_PROBES) {
  skip(nodeBackup.CAPTURE.find((c) => c.id === 'machine-report'),
    'BACKUP_NO_MACHINE_PROBES is set, so the machine report was not taken');
} else {
  const item = nodeBackup.CAPTURE.find((c) => c.id === 'machine-report');
  const parts = [];
  const section = (title, value) => {
    parts.push(`## ${title}\n`);
    parts.push(value && value.trim() ? value.trim() : '(could not be read on this machine)');
    parts.push('');
  };
  section('macOS', run('sw_vers', []));
  section('Node', `${run('node', ['-v']) || ''}\nnpm ${run('npm', ['-v']) || ''}`);
  section('Homebrew packages installed by hand', run('brew', ['leaves'], { timeoutMs: 60000 }));
  section('launchd jobs loaded', (run('launchctl', ['list']) || '')
    .split('\n').filter((l) => /starcaster|danechristensen|alphire/i.test(l)).join('\n'));
  section('Checkouts', nodeProvision.requiredRepos()
    .map((r) => `${r.name}: ${exists(path.join(r.home, '.git')) ? r.home.replace(HOME, '~') : (nodeProvision.findRepoElsewhere(r.name, r.home, HOME) || 'NOT ON THIS MACHINE').replace(HOME, '~')}`)
    .join('\n'));
  // keepOutputOnFailure: doctor:node exits 1 on any FAIL, and a FAIL is
  // precisely what the replacement machine needs to be compared against.
  section('doctor:node, in full', run('npm', ['run', '--silent', 'doctor:node'], { cwd: ROOT, timeoutMs: 180000, keepOutputOnFailure: true }));

  const text = `# What was on \`${node.name}\`\n\nRecorded ${new Date().toISOString()}.\n\n`
    + 'This is the comparison sheet. Stand the replacement machine up, run `npm run doctor:node`\n'
    + 'on it, and diff it against the section below: anything that differs is something the\n'
    + 'rebuild has not finished doing.\n\n'
    + parts.join('\n');

  const hits = nodeBackup.scanForSecrets(text);
  if (hits.length) {
    // The report is generated, so a hit here means a command printed something
    // it should not have. Holding it back is right, and so is being loud: this
    // is a finding about the commands, not about the backup.
    skip(item, `held back — the generated report matched ${hits.map((h) => h.name).join(' and ')}, which means one of the commands it runs is printing a credential. That is worth fixing.`);
    hardFailure = true;
  } else if (DRY) {
    record(item, 1, Buffer.byteLength(text));
  } else {
    const dest = path.join(stage, 'files', 'machine-report', 'machine-report.md');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
    record(item, 1, Buffer.byteLength(text));
  }
}

// ---------------------------------------------------------------------------
// The manifest.
// ---------------------------------------------------------------------------

const takenAt = new Date().toISOString();
const manifest = nodeBackup.renderManifest({
  node: node.name,
  takenAt,
  captured,
  skipped,
  totalBytes,
  gitBundles,
  notes,
});

say('');
say(`${captured.length} captured, ${skipped.length} skipped, ${nodeBackup.humanBytes(totalBytes)} total.`);

if (DRY) {
  say('');
  say('DRY RUN — nothing was written and nothing was pushed. The manifest it would write:');
  say('');
  say(manifest.split('\n').map((l) => `  │ ${l}`).join('\n'));
  flush();
  process.exit(hardFailure ? 1 : 0);
}

fs.writeFileSync(path.join(stage, 'MANIFEST.md'), manifest);

if (LOCAL_ONLY) {
  keepStage = true;
  say('');
  say(`--local-only — staged and not pushed. It is at:\n  ${stage}`);
  flush();
  process.exit(hardFailure ? 1 : 0);
}

// ---------------------------------------------------------------------------
// The push.
//
// A cached clone rather than a fresh one each night: a fresh clone re-downloads
// the whole history every time, and the history is the point of using a repo.
// Each machine writes only into its OWN folder, so two machines backing up in
// the same minute touch disjoint paths and the rebase resolves without a
// conflict ever being possible.
// ---------------------------------------------------------------------------

/**
 * Record a failed push or clone, say why, and raise the alarm once enough of
 * them are in a row. Never writes the success stamp.
 */
function pushFailed(what, res) {
  const { code, reason } = nodeBackup.classifyPushFailure(res.stderr, { timedOut: res.timedOut });
  const record = nodeBackup.recordPushFailure(lastFailure, { at: new Date().toISOString(), code, reason });
  try {
    fs.mkdirSync(path.dirname(failureFile), { recursive: true });
    fs.writeFileSync(failureFile, JSON.stringify(record, null, 2));
  } catch (err) {
    say(`NOTE: the failure could not be recorded (${err.code || err.message}), so the next wake will not back off.`);
  }
  const wait = nodeBackup.pushRetryDelayMs(record.count);
  say(`This is failure ${record.count} in a row. A scheduled run waits ${nodeBackup.ageText(wait)} before trying again;`
    + ' a run started by hand tries straight away.');
  if (nodeBackup.pushFailureAlarmDue(record)) {
    raiseAlarm(`could not ${what} ${record.count} times in a row since ${nodeBackup.mountainTime(Date.parse(record.firstAt))}: ${reason}. `
      + 'Nothing from this machine has reached the backup repo since.');
  }
  return reason;
}

const cache = path.join(HOME, 'Library', 'Application Support', 'starcaster', 'backup', 'repo');
const remote = process.env.BACKUP_REMOTE || `https://github.com/${nodeBackup.BACKUP_REPO}.git`;

if (!exists(path.join(cache, '.git'))) {
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  say('');
  say(`Cloning the backup repo (first run on this machine)…`);
  const cloned = runCapture('git', ['clone', '--quiet', remote, cache], { timeoutMs: 300000 });
  if (!cloned.ok) {
    say('');
    const why = nodeBackup.classifyPushFailure(cloned.stderr, { timedOut: cloned.timedOut }).reason;
    say(`COULD NOT REACH THE BACKUP REPO — ${nodeBackup.BACKUP_REPO}: ${why}.`);
    say('The backup was taken but has not left this machine, and nothing of it was kept:');
    say(`the clone at ${cache.replace(HOME, '~')} could not be made, and the temporary copy is`);
    say('removed so it cannot fill the disk. The next run takes a fresh one.');
    say('');
    say('Either the repo does not exist yet or this machine cannot authenticate to GitHub.');
    say(`  Create it:       gh repo create ${nodeBackup.BACKUP_REPO} --private`);
    say('  Authenticate:    gh auth login && gh auth setup-git');
    pushFailed('reach the backup repo', cloned);
    flush();
    process.exit(2);
  }
}

// The fetch is what makes origin/HEAD current. If it fails and we carry on,
// the reset lands on a stale tip and the push is then refused as
// non-fast-forward — reported as "the backup repo moved on GitHub" when the
// real cause was never reaching it (SC-950 review). So it says why and stops.
const fetched = runCapture('git', ['-C', cache, 'fetch', '--quiet', 'origin'], { timeoutMs: 120000 });
if (!fetched.ok) {
  const why = nodeBackup.classifyPushFailure(fetched.stderr, { timedOut: fetched.timedOut }).reason;
  say('');
  say(`COULD NOT PUSH — could not fetch the backup repo first: ${why}.`);
  say('Nothing was committed; the temporary copy is removed and the next try takes a fresh one.');
  pushFailed('fetch the backup repo', fetched);
  flush();
  process.exit(1);
}
run('git', ['-C', cache, 'reset', '--hard', '--quiet', 'origin/HEAD'], { timeoutMs: 60000 });
// After a failed push, the commit that could not leave is still in the clone's
// object store, and the reset above has just orphaned it — ~600 MB a try on
// 11/30 (SC-949 review). Expire and prune it, only on a run that follows a
// failure, so an ordinary night pays nothing for this.
if (lastFailure) {
  run('git', ['-C', cache, 'reflog', 'expire', '--expire=now', '--all'], { timeoutMs: 60000 });
  run('git', ['-C', cache, 'gc', '--quiet', '--prune=now'], { timeoutMs: 600000 });
}

const folder = path.join(cache, nodeBackup.nodeFolder(node.name));
fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });
fs.cpSync(stage, folder, { recursive: true });

run('git', ['-C', cache, 'add', '--all', nodeBackup.nodeFolder(node.name)]);
const staged = run('git', ['-C', cache, 'diff', '--cached', '--name-only']) || '';

if (!staged.trim()) {
  say('');
  say('Nothing on this machine has changed since the last backup — no new copy was pushed.');
} else {
  const msg = `${node.name}: backup ${takenAt}\n\n${captured.length} items, ${nodeBackup.humanBytes(totalBytes)}.`
    + `${skipped.length ? ` ${skipped.length} skipped (see MANIFEST.md).` : ''}`;
  if (run('git', ['-C', cache, 'commit', '--quiet', '-m', msg]) === null) {
    say('');
    say('The backup was staged into the repo clone but the commit failed. It is at:');
    say(`  ${folder}`);
    flush();
    process.exit(1);
  }
  const pushed = runCapture('git', ['-C', cache, 'push', '--quiet', 'origin', 'HEAD'], { timeoutMs: 300000 });
  if (!pushed.ok) {
    const why = nodeBackup.classifyPushFailure(pushed.stderr, { timedOut: pushed.timedOut }).reason;
    say('');
    say(`COULD NOT PUSH — ${why}.`);
    say('The backup is committed in the local clone but has not left this machine:');
    say(`  ${folder}`);
    say('  Retry with: git -C "$HOME/Library/Application Support/starcaster/backup/repo" push origin HEAD');
    pushFailed('push the backup', pushed);
    flush();
    process.exit(1);
  }
  say('');
  say(`Pushed to ${nodeBackup.BACKUP_REPO} under ${nodeBackup.nodeFolder(node.name)}/.`);
}

// The repo has everything this machine has, so whatever failed before is over:
// the back-off ends and a standing alarm is closed, so the next fault is
// announced straight away rather than swallowed by this one's 6-hour window.
if (lastFailure) {
  try { fs.rmSync(failureFile, { force: true }); } catch (_) { /* the next success retries */ }
  say(`The earlier push failure (${lastFailure.reason || 'reason not recorded'}) is over: this run reached the backup repo.`);
}
try { fs.rmSync(alarmStampFile(), { force: true }); } catch (_) { /* harmless: it only throttles */ }

// ---------------------------------------------------------------------------
// The stamp. Written LAST and only on a real success, for the same reason
// lib/nodeHeartbeat.js writes a beat last: a stamp written by reaching the end
// of the function is a stamp that records the code path running, not the
// backup working — and `doctor:node` reads this to tell somebody they are safe.
// ---------------------------------------------------------------------------

if (!hardFailure) {
  fs.mkdirSync(path.dirname(stampFile), { recursive: true });
  fs.writeFileSync(stampFile, JSON.stringify({
    node: node.name,
    at: takenAt,
    items: captured.length,
    skipped: skipped.length,
    bytes: totalBytes,
    repo: nodeBackup.BACKUP_REPO,
  }, null, 2));
} else {
  say('');
  say('NO STAMP WRITTEN — something the inventory requires could not be captured, so this');
  say('does not count as a backup and `doctor:node` will keep saying one is due.');
}

flush();
process.exit(hardFailure ? 1 : 0);   // the 'exit' handler removes the staging copy
