'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * SC-965: the Pause AI switch. A paused (or unreadable) switch puts a paid
 * job back with no attempt used and no AI call; free steps never ask.
 */

const { openQueue } = require('../../workers/studio/queue.js');
const { runMoments, enqueueMoments, STAGE_MOMENTS } = require('../../workers/studio/momentsPass.js');
const { aiPauseState, resetSeen, PAUSE_HOLD_MS } = require('../../workers/studio/aiPause.js');
const { toView } = require('../../lib/videoStudioAiPauseStore.js');

const PROJECT = 'proj_studio';
const ENV = { STUDIO_PROJECT_ID: PROJECT };
const SRC = '11111111-1111-4111-8111-111111111111';
const T0 = Date.parse('2026-12-09T20:00:00Z');

function tmpQueue(t, clock) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-pause-'));
  const queue = openQueue(path.join(dir, 'queue.sqlite'), { clock });
  t.after(() => { queue.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return queue;
}

function run(queue, readAiPause, calls) {
  return runMoments({
    queue, owner: 'pause-test', env: ENV, readAiPause, log: () => {},
    // Any of these being reached means the pass went past the switch.
    catalog: new Proxy({}, { get: () => () => { calls.push('catalog'); throw new Error('reached the catalog'); } }),
    readBrief: async () => { calls.push('brief'); throw new Error('reached the notes'); },
    score: async () => { calls.push('score'); throw new Error('made an AI call'); },
  });
}

for (const [name, read, why] of [
  ['paused', async () => ({ ok: true, status: 200, data: { paused: true } }), /switch is on/],
  ['unreadable', async () => ({ ok: false, status: 500, error: 'relation does not exist' }), /could not be read/],
  ['read that throws', async () => { throw new Error('socket hang up'); }, /could not be read/],
]) {
  test(`${name}: no AI call, job put back, no attempt used, not failed or blocked`, async (t) => {
    resetSeen();
    let at = T0;
    const queue = tmpQueue(t, () => at);
    enqueueMoments(queue, { sourceId: SRC });
    const calls = [];
    const report = await run(queue, read, calls);
    assert.deepEqual(calls, [], 'nothing past the switch was touched');
    assert.equal(report.paused.length, 1);
    assert.match(report.paused[0].reason, why);
    assert.equal(report.failed.length + report.blocked.length, 0);
    const job = queue.listJobs({ stage: STAGE_MOMENTS })[0];
    assert.equal(job.state, 'pending');
    assert.equal(job.attempts, 0);
    assert.equal(job.runAfter, T0 + PAUSE_HOLD_MS);
  });
}

test('unpaused: the job goes on past the switch (reaches the catalog)', async (t) => {
  resetSeen();
  const queue = tmpQueue(t, () => T0);
  enqueueMoments(queue, { sourceId: SRC });
  const calls = [];
  const report = await run(queue, async () => ({ ok: true, status: 200, data: { paused: false } }), calls);
  assert.ok(calls.includes('catalog'));
  assert.equal(report.paused, undefined);
});

test('no project means the switch cannot be read, so AI stays paused', async () => {
  resetSeen();
  const s = await aiPauseState({ scope: null, log: () => {} });
  assert.equal(s.paused, true);
  assert.equal(s.unreadable, true);
});

test('the daemon logs one line when the switch changes, not one per tick', async () => {
  resetSeen();
  const lines = [];
  const on = async () => ({ ok: true, data: { paused: true } });
  const off = async () => ({ ok: true, data: { paused: false } });
  const scope = { projectId: PROJECT };
  await aiPauseState({ scope, read: on, log: (l) => lines.push(l) });
  await aiPauseState({ scope, read: on, log: (l) => lines.push(l) });
  await aiPauseState({ scope, read: off, log: (l) => lines.push(l) });
  assert.equal(lines.length, 2);
});

test('free steps never ask the switch: only the three paid passes import it', () => {
  const dir = path.join(__dirname, '..', '..', 'workers', 'studio');
  const users = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'aiPause.js')
    .filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes("require('./aiPause.js')")).sort();
  assert.deepEqual(users, ['momentsPass.js', 'recutPass.js', 'youtubeCopyPass.js']);
});

test('a project that never switched it reads as not paused', () => {
  assert.equal(toView(null).paused, false);
  assert.equal(toView({ ai_paused: true, paused_by: 'Dane' }).paused, true);
});
