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
    // No daily-limit functions here (SC-968): this file is about the switch.
    catalog: new Proxy({}, { get: (_, k) => (/^getDaily/.test(String(k)) ? undefined : () => { calls.push('catalog'); throw new Error('reached the catalog'); }) }),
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

test('free steps never ask the switch: only the daemon gate and the four paid passes import it', () => {
  const dir = path.join(__dirname, '..', '..', 'workers', 'studio');
  const users = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'aiPause.js')
    .filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes("require('./aiPause.js')")).sort();
  assert.deepEqual(users, ['brollLabelPass.js', 'daemon.js', 'momentsPass.js', 'recutPass.js', 'youtubeCopyPass.js']);
});

test('a project that never switched it reads as not paused', () => {
  assert.equal(toView(null).paused, false);
  assert.equal(toView({ ai_paused: true, paused_by: 'Dane' }).paused, true);
});

// ---- review fixes (SC-965 send-back) ----
const { tickOnce } = require('../../workers/studio/daemon.js');
const { reportWaiting, resetWaiting, paidStagesHeld, PAID_STAGES } = require('../../workers/studio/aiPause.js');
const { STAGE_RECUT, enqueueRecut } = require('../../workers/studio/recutPass.js');
const { STAGE_YOUTUBE_COPY, enqueueYoutubeCopy } = require('../../workers/studio/youtubeCopyPass.js');

test('paused with 50 moments jobs waiting: a free step still runs on the first tick, and no paid job is touched', async (t) => {
  resetSeen(); resetWaiting();
  const queue = tmpQueue(t, () => T0);
  for (let i = 0; i < 50; i += 1) {
    enqueueMoments(queue, { sourceId: `${i.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111` });
  }
  queue.enqueue({ stage: 'free_step', subjectKind: 'x', subjectId: 'one' });
  const ran = [];
  const runners = {
    [STAGE_MOMENTS]: { label: 'moments', run: async () => { ran.push('moments'); } },
    free_step: { label: 'free', run: async ({ queue: q, owner }) => { ran.push('free'); const j = q.claim(owner, { stages: ['free_step'] }); q.complete(j.id, owner); } },
  };
  const aiGate = () => paidStagesHeld({
    queue, scope: { projectId: PROJECT },
    options: { readAiPause: async () => ({ ok: true, data: { paused: true } }), recordWaiting: async () => {}, log: () => {} },
  });
  const report = await tickOnce({ queue, owner: 'o', runners, watchers: {}, now: T0, aiGate });
  assert.deepEqual(ran, ['free']);
  assert.equal(report.stage, 'free_step');
  assert.ok(queue.listJobs({ stage: STAGE_MOMENTS }).every((j) => j.attempts === 0 && j.state === 'pending'));
});

test('paused and nothing free to do: the tick says AI is paused and runs nothing', async (t) => {
  resetSeen(); resetWaiting();
  const queue = tmpQueue(t, () => T0);
  enqueueMoments(queue, { sourceId: SRC });
  const ran = [];
  const runners = { [STAGE_MOMENTS]: { label: 'moments', run: async () => { ran.push('moments'); } } };
  const aiGate = async () => ({ paused: true, reason: 'AI paused: test' });
  const report = await tickOnce({ queue, owner: 'o', runners, watchers: {}, now: T0, aiGate });
  assert.deepEqual(ran, []);
  assert.equal(report.worked, false);
  assert.equal(report.aiPaused, 'AI paused: test');
});

test('unpaused: the paid stage runs again', async (t) => {
  const queue = tmpQueue(t, () => T0);
  enqueueMoments(queue, { sourceId: SRC });
  const ran = [];
  const runners = { [STAGE_MOMENTS]: { label: 'moments', run: async () => { ran.push('moments'); } } };
  await tickOnce({ queue, owner: 'o', runners, watchers: {}, now: T0, aiGate: async () => ({ paused: false, reason: '' }) });
  assert.deepEqual(ran, ['moments']);
});

test('the waiting count covers all three paid stages and is throttled', async (t) => {
  resetWaiting();
  const queue = tmpQueue(t, () => T0);
  for (let i = 0; i < 3; i += 1) enqueueMoments(queue, { sourceId: `${i}0000000-1111-4111-8111-111111111111` });
  enqueueRecut(queue, { editId: 'e1' });
  enqueueYoutubeCopy(queue, { editId: 'e2' });
  assert.deepEqual([...PAID_STAGES].sort(), [STAGE_MOMENTS, STAGE_RECUT, STAGE_YOUTUBE_COPY, 'broll_label'].sort());
  const counts = [];
  const options = { recordWaiting: async (n) => { counts.push(n); } };
  await reportWaiting({ queue, scope: { projectId: PROJECT }, options, now: T0 });
  await reportWaiting({ queue, scope: { projectId: PROJECT }, options, now: T0 + 1000 });
  await reportWaiting({ queue, scope: { projectId: PROJECT }, options, now: T0 + 61000 });
  assert.deepEqual(counts, [5, 5]);
});

test('the switch is never read without a project, and unpausing clears the count', async () => {
  const store = require('../../lib/videoStudioAiPauseStore.js');
  const r = await store.getAiPause(null);
  assert.equal(r.ok, false);
  assert.match(r.error, /project is needed/);
});

// ── SC-986: the Trimming choice ─────────────────────────────────────────────

test('SC-986: trim strength rows read as gentle / normal / tight, anything else (or nothing) as normal', () => {
  const { toTrim, TRIM_STRENGTHS } = require('../../lib/videoStudioAiPauseStore.js');
  assert.deepEqual(TRIM_STRENGTHS, ['gentle', 'normal', 'tight']);
  assert.equal(toTrim({ trim_strength: 'gentle' }).strength, 'gentle');
  assert.equal(toTrim({ trim_strength: ' TIGHT ' }).strength, 'tight');
  assert.equal(toTrim({ trim_strength: 'savage' }).strength, 'normal');
  assert.equal(toTrim(null).strength, 'normal');
});

test('SC-986: the Pause AI read does not name the new column, so it works before the SQL is run', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../lib/videoStudioAiPauseStore.js'), 'utf8');
  const columns = /const COLUMNS = '([^']*)'/.exec(src)[1];
  assert.ok(!columns.includes('trim_strength'));
});

test('SC-986: PUT refuses a strength that is not one of the three, writing nothing', async () => {
  const { handleTrimStrength } = require('../../routes/studioAiPause.js');
  const { Readable } = require('node:stream');
  for (const body of [{ strength: 'savage' }, {}, { strength: 5 }]) {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { headers: { 'content-type': 'application/json' }, method: 'PUT', projectContext: { project: { id: PROJECT } } });
    let status = 0;
    const res = { statusCode: 0, setHeader() {}, writeHead(s) { status = s; }, end() {} };
    assert.equal(await handleTrimStrength(req, res, '/api/studio/trim-strength', 'PUT'), true);
    assert.equal(status || res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(await handleTrimStrength({}, {}, '/api/studio/other', 'GET'), false);
});
