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
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { checkRole } = require('../lib/nodeRoles.js');
const { decide, verdictAfter, gb, DEFAULT_MARGIN_BYTES } = require('../lib/diskKeeper.js');
const { resolveDiskFloorBytes, freeBytesFor } = require('../workers/studio/ingest.js');

const dryRun = process.argv.includes('--dry-run');
const say = (line) => console.log(`disk-keeper: ${line}`);

const role = checkRole('disk-keeper');
if (!role.owned) {
  say(role.message.split('\n')[0]);
  process.exit(role.verdict === 'other-node' ? 3 : 2);
}

const floor = resolveDiskFloorBytes();
if (!floor.ok) { say(`CANNOT TELL — ${floor.error}`); process.exit(2); }

const cacheDir = process.env.STUDIO_CACHE_DIR || path.join(os.homedir(), 'Studio', 'cache');
const readFree = () => freeBytesFor(cacheDir);

const before = readFree();
if (!before.ok) { say(`CANNOT TELL — ${before.error?.message || before.error}`); process.exit(2); }

const plan = decide({ freeBytes: before.value, floorBytes: floor.value });
const head = `free ${gb(before.value)} GB, floor ${gb(floor.value)} GB, margin ${gb(DEFAULT_MARGIN_BYTES)} GB (acts below ${gb(plan.thresholdBytes)} GB)`;

if (plan.action === 'nothing') {
  say(`${head} — nothing to do`);
  beat();
  process.exit(0);
}

if (dryRun) {
  say(`${head} — would thin about ${gb(plan.needBytes)} GB of local snapshots (dry run, nothing changed)`);
  process.exit(0);
}

const run = spawnSync('tmutil', ['thinlocalsnapshots', '/', String(plan.needBytes), '4'], { encoding: 'utf8' });
if (run.error || run.status !== 0) {
  say(`${head} — CANNOT TELL: tmutil refused (${run.error?.message || (run.stderr || run.stdout || `exit ${run.status}`).trim()})`);
  process.exit(2);
}

const after = readFree();
if (!after.ok) { say(`${head} — thinned, but CANNOT TELL the result: ${after.error?.message || after.error}`); process.exit(2); }

const code = verdictAfter({ freeBytes: after.value, floorBytes: floor.value });
say(`${head} — thinned about ${gb(plan.needBytes)} GB; free now ${gb(after.value)} GB${code === 0 ? '' : ' — STILL BELOW THE FLOOR'}`);
if (code === 0) beat();
process.exit(code);

function beat() {
  if (dryRun) return;
  const r = spawnSync(process.execPath, ['scripts/node_heartbeat.mjs', '--beat', '--role', 'disk-keeper'], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) say(`(could not record the beat: ${(r.stderr || r.stdout || '').trim().split('\n')[0]})`);
}
