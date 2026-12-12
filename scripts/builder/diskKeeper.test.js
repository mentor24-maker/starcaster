'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, verdictAfter, GIB, DEFAULT_MARGIN_BYTES } = require('../../lib/diskKeeper.js');
const { ROLES } = require('../../lib/nodeRoles.js');
const heartbeat = require('../../lib/nodeHeartbeat.js');

const FLOOR = 50 * GIB;

test('above floor + margin: nothing to do', () => {
  assert.equal(decide({ freeBytes: 71 * GIB, floorBytes: FLOOR }).action, 'nothing');
  assert.equal(decide({ freeBytes: 70 * GIB, floorBytes: FLOOR }).action, 'nothing');
});

test('below the margin: thin exactly the shortfall', () => {
  const d = decide({ freeBytes: 55 * GIB, floorBytes: FLOOR });
  assert.equal(d.action, 'thin');
  assert.equal(d.needBytes, 15 * GIB);
  assert.equal(d.thresholdBytes, 70 * GIB);
});

test('the margin follows whatever floor the worker resolved', () => {
  assert.equal(decide({ freeBytes: 10 * GIB, floorBytes: 20 * GIB }).thresholdBytes, 20 * GIB + DEFAULT_MARGIN_BYTES);
});

test('an unreadable disk or floor is CANNOT TELL, never nothing-to-do', () => {
  for (const freeBytes of [null, undefined, NaN, -1, '70']) {
    assert.equal(decide({ freeBytes, floorBytes: FLOOR }).action, 'cannot-tell');
  }
  assert.equal(decide({ freeBytes: 60 * GIB, floorBytes: NaN }).action, 'cannot-tell');
});

test('verdict after thinning: 0 at or above the floor, 1 below, 2 unreadable', () => {
  assert.equal(verdictAfter({ freeBytes: FLOOR, floorBytes: FLOOR }), 0);
  assert.equal(verdictAfter({ freeBytes: FLOOR - 1, floorBytes: FLOOR }), 1);
  assert.equal(verdictAfter({ freeBytes: null, floorBytes: FLOOR }), 2);
});

test('disk-keeper is owned by the Mini and is a beat emitter every 15 minutes', () => {
  assert.equal(ROLES['disk-keeper'].owner, 'mac-mini');
  assert.ok(heartbeat.BEAT_EMITTERS['disk-keeper']);
  assert.equal(heartbeat.NOT_REPORTING_WHY['disk-keeper'], undefined);
  assert.equal(heartbeat.BEAT_EMITTERS['disk-keeper'].intervalMs, 15 * 60 * 1000);
});

test('a floor setting that cannot be read ends in CANNOT TELL (exit 2), not a crash', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('node:path');
  const fs = require('node:fs');
  const os = require('node:os');
  // Be the Mini for this one run, so the test means the same on every machine (CI has no identity file).
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-home-'));
  fs.writeFileSync(path.join(home, '.alphire-node'), 'mac-mini\n');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'disk_keeper.mjs'), '--dry-run'], {
    env: { ...process.env, HOME: home, STUDIO_DISK_FLOOR_BYTES: 'banana' }, encoding: 'utf8',
  });
  const out = `${r.stdout}${r.stderr}`;
  assert.doesNotMatch(out, /ReferenceError|before initialization/);
  assert.equal(r.status, 2, out);
  assert.match(out, /CANNOT TELL/);
});
