#!/usr/bin/env node
/**
 * Keep the Mini's disk above Reel Spinner's floor (SC-988).
 *
 *   npm run disk-keeper              # thin local snapshots if free space is near the floor
 *   npm run disk-keeper -- --dry-run # say what it would do, do nothing
 *
 * Exit 0: free space ends at or above the floor. 1: still below it after
 * thinning. 2: could not tell (disk unreadable, tmutil refused) — never a pass.
 * 3: another machine's job (a normal outcome, like node:owns).
 *
 * The decision is lib/diskKeeper.js; the floor and the free-space reading are
 * the studio worker's own (workers/studio/ingest.js), so there is one number.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { checkRole } = require('../lib/nodeRoles.js');
const { decide, verdictAfter, gb, DEFAULT_MARGIN_BYTES } = require('../lib/diskKeeper.js');
const { resolveDiskFloorBytes, freeBytesFor } = require('../workers/studio/ingest.js');
const diskTicket = require('../lib/diskSpaceTicket.js');
const heartbeat = require('../lib/nodeHeartbeat.js');
const digest = require('../lib/pulseDigest.js');

const dryRun = process.argv.includes('--dry-run');
const say = (line) => console.log(`disk-keeper: ${line}`);

const role = checkRole('disk-keeper');
if (!role.owned) {
  say(role.message.split('\n')[0]);
  process.exit(role.verdict === 'other-node' ? 3 : 2);
}

const STAMP = path.join(heartbeat.heartbeatDir(), 'disk-keeper-ticket.json');
const readState = () => { try { return JSON.parse(fs.readFileSync(STAMP, 'utf8')); } catch { return {}; } };

const cacheDir = process.env.STUDIO_CACHE_DIR || path.join(os.homedir(), 'Studio', 'cache');
const readFree = () => freeBytesFor(cacheDir);

const floor = resolveDiskFloorBytes();
if (!floor.ok) { await report({ why: floor.error }); say(`CANNOT TELL — ${floor.error}`); process.exit(2); }

const before = readFree();
if (!before.ok) {
  const why = String(before.error?.message || before.error);
  await report({ floorBytes: floor.value, why });
  say(`CANNOT TELL — ${why}`);
  process.exit(2);
}

const plan = decide({ freeBytes: before.value, floorBytes: floor.value });
const head = `free ${gb(before.value)} GB, floor ${gb(floor.value)} GB, margin ${gb(DEFAULT_MARGIN_BYTES)} GB (acts below ${gb(plan.thresholdBytes)} GB)`;

if (plan.action === 'nothing') {
  say(`${head} — nothing to do`);
  await report({ freeBytes: before.value, floorBytes: floor.value });
  beat();
  process.exit(0);
}

if (dryRun) {
  say(`${head} — would thin about ${gb(plan.needBytes)} GB of local snapshots (dry run, nothing changed)`);
  await report({ freeBytes: before.value, floorBytes: floor.value });
  process.exit(0);
}

const run = spawnSync('tmutil', ['thinlocalsnapshots', '/', String(plan.needBytes), '4'], { encoding: 'utf8' });
if (run.error || run.status !== 0) {
  const why = `tmutil refused (${run.error?.message || (run.stderr || run.stdout || `exit ${run.status}`).trim()})`;
  say(`${head} — CANNOT TELL: ${why}`);
  // The disk WAS read, so say what it holds; a below-floor reading still alarms.
  await report({ freeBytes: before.value, floorBytes: floor.value, why, thinned: `tried to thin snapshots, but ${why}` });
  process.exit(2);
}

const after = readFree();
if (!after.ok) {
  const why = String(after.error?.message || after.error);
  say(`${head} — thinned, but CANNOT TELL the result: ${why}`);
  await report({ floorBytes: floor.value, why });
  process.exit(2);
}

const code = verdictAfter({ freeBytes: after.value, floorBytes: floor.value });
say(`${head} — thinned about ${gb(plan.needBytes)} GB; free now ${gb(after.value)} GB${code === 0 ? '' : ' — STILL BELOW THE FLOOR'}`);
await report({ freeBytes: after.value, floorBytes: floor.value, thinned: `thinned about ${gb(plan.needBytes)} GB of local snapshots` });
if (code === 0) beat();
process.exit(code);

// ---- the ticket and the alarm (SC-989) ----


/** What is big on this disk, for the ticket. Every read can fail and says so. */
function gatherUsage() {
  const home = os.homedir();
  const snaps = spawnSync('tmutil', ['listlocalsnapshots', '/'], { encoding: 'utf8', timeout: 30000 });
  const count = snaps.status === 0 ? String(snaps.stdout || '').split('\n').filter((l) => /com\.apple\.TimeMachine/.test(l)).length : null;
  return [
    { label: 'Local Time Machine snapshots', note: count === null ? 'could not be listed' : `${count} held (their size is not measurable, but each holds every block deleted since it was taken)` },
    { label: 'Docker disk (~/.colima)', bytes: diskTicket.measureKb(path.join(home, '.colima')) },
    { label: 'Agent session transcripts (~/.claude/projects)', bytes: diskTicket.measureKb(path.join(home, '.claude', 'projects')) },
    { label: 'Reel Spinner cache (~/Studio/cache)', bytes: diskTicket.measureKb(cacheDir) },
  ];
}

/** Recordings waiting to be taken in: the studio queue's pending/running ingest jobs. null = could not count. */
function countWaiting() {
  const file = process.env.STUDIO_QUEUE_FILE || path.join(os.homedir(), 'Studio', 'queue.sqlite');
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return Number(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE stage = 'ingest' AND state IN ('pending','running')").get().n);
    } finally { db.close(); }
  } catch { return null; }
}

/**
 * Rewrite the "Mac Mini disk space" ticket and, the first time the disk goes
 * below the floor, post one ALARM line. Never throws and never changes the
 * keeper's exit code: failing to tell Dane is said out loud, not hidden.
 */
async function report({ freeBytes = null, floorBytes = null, thinned = '', why = '' }) {
  const state = readState();
  const verdict = diskTicket.verdictOf({ freeBytes, floorBytes });
  const prev = state.ticket || null;
  // Never invent an OK ticket from nothing: it exists to say when something is wrong.
  if (verdict === 'ok' && (!prev || prev.fingerprint === 'ok')) {
    // Recovered before any ticket was written: still end the 6h alarm window, or a second drop stays silent.
    if (state.alarmedAt && !dryRun) saveState({ ...state, alarmedAt: '' });
    return;
  }
  const now = Date.now();
  const waiting = verdict === 'ok' ? null : countWaiting();
  const rendered = diskTicket.renderDiskTicket({
    freeBytes, floorBytes, thinned, why, waiting, now, node: role.node?.name || '',
    usage: verdict === 'ok' ? [] : gatherUsage(),
  });
  const alarm = diskTicket.planAlarm({ verdict, state, now });

  if (dryRun) {
    say(`--- would write the "${diskTicket.TASK_NAME}" ticket (assign Dane: ${rendered.assign}) ---\n${rendered.body}`);
    if (alarm.post) say(`--- would post to the bus ---\n${diskTicket.renderAlarm({ freeBytes, floorBytes, waiting, node: role.node?.name, now })}`);
    say('--- (dry run: nothing written, nothing posted, nothing stamped) ---');
    return;
  }

  const next = { ...state };
  let url = prev && prev.url;
  if (diskTicket.ticketDue({ rendered, state: prev || {}, now })) {
    try {
      const tracker = require('./lib/trackerDoor.cjs');
      const wrote = await tracker.writeStandingTicket({
        name: diskTicket.TASK_NAME, body: rendered.body, assign: rendered.assign,
        remembered: prev && prev.id, status: 'Live', verdict: digest.digestWriteVerdict,
      });
      if (wrote.ok) {
        url = wrote.url || '';
        next.ticket = { id: wrote.id, url, writtenAt: new Date(now).toISOString(), fingerprint: rendered.fingerprint, assign: rendered.assign };
        say(`rewrote "${diskTicket.TASK_NAME}" ${url || wrote.id} — ${rendered.verdict}`);
      } else {
        say(`could NOT rewrite the "${diskTicket.TASK_NAME}" ticket — ${wrote.why}`);
      }
    } catch (err) {
      say(`could NOT rewrite the "${diskTicket.TASK_NAME}" ticket — ${String(err?.message || err).slice(0, 200)}`);
    }
  }
  if (alarm.post) {
    try {
      require('./lib/clickup.cjs').postBusMessage(diskTicket.renderAlarm({ freeBytes, floorBytes, waiting, ticketUrl: url, node: role.node?.name, now }));
      next.alarmedAt = alarm.next;
      say('posted the ALARM line to the bus.');
    } catch (err) {
      say(`could NOT post the ALARM line (${String(err?.message || err).slice(0, 200)}); will try again next run.`);
    }
  } else if (verdict === 'ok') {
    next.alarmedAt = '';
  }
  saveState(next);
}

function saveState(state) {
  try {
    fs.mkdirSync(heartbeat.heartbeatDir(), { recursive: true });
    fs.writeFileSync(STAMP, `${JSON.stringify(state, null, 2)}\n`);
  } catch (err) {
    say(`could NOT save the ticket's bookkeeping (${String(err?.message || err).slice(0, 200)}); the ticket may be rewritten or the alarm repeated next run.`);
  }
}

function beat() {
  if (dryRun) return;
  const r = spawnSync(process.execPath, ['scripts/node_heartbeat.mjs', '--beat', '--role', 'disk-keeper'], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) say(`(could not record the beat: ${(r.stderr || r.stdout || '').trim().split('\n')[0]})`);
}
