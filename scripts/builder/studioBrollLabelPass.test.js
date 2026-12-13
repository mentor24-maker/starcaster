'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * SC-996: a proposed name for each cutaway, read off the picture. The door,
 * ffmpeg and the catalog are faked; what is checked is the rule: one read per
 * stretch, Dane's own label never read for, "nothing readable" kept, and the
 * Pause AI switch honoured with no AI call.
 */

const { openQueue } = require('../../workers/studio/queue.js');
const pass = require('../../workers/studio/brollLabelPass.js');
const rules = require('../../lib/brollLabels.js');
const { resetSeen } = require('../../workers/studio/aiPause.js');

const PROJECT = 'proj_studio';
const ENV = { STUDIO_PROJECT_ID: PROJECT };
const SRC = '11111111-1111-4111-8111-111111111111';
const T0 = Date.parse('2026-12-12T20:00:00Z');

function tmpQueue(t, clock = () => T0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'broll-label-'));
  const queue = openQueue(path.join(dir, 'queue.sqlite'), { clock });
  t.after(() => { queue.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return queue;
}

const clip = (broll) => ({ type: 'clip', source_id: SRC, in_s: 0, out_s: 60, broll });
const piece = (inS, extra = {}) => ({ source_id: SRC, in_s: inS, start_s: 0, end_s: 4, ...extra });

/** A catalog that keeps proposals in memory. */
function fakeCatalog({ edits = [], kept = [] } = {}) {
  const rows = [...kept];
  return {
    rows,
    listHandEdits: async () => ({ ok: true, data: edits }),
    listLabels: async () => ({ ok: true, data: rows }),
    saveLabel: async (l) => { const row = { sourceId: l.sourceId, atS: l.atS, state: l.state, label: l.label }; rows.push(row); return { ok: true, data: row }; },
    getSourceById: async () => ({ ok: true, data: { proxyPath: '/proxy.mp4', localPath: '' } }),
  };
}

function runWith(queue, catalog, { generate, pause } = {}) {
  return pass.runBrollLabel({
    queue, owner: 't', env: ENV, catalog, generate, log: () => {},
    readAiPause: pause || (async () => ({ ok: true, data: { paused: false } })),
    exists: () => true,
    ffmpeg: (args) => { fs.writeFileSync(args[args.length - 1], Buffer.from([0xff, 0xd8, 0xff, 0xd9])); return { ok: true }; },
  });
}

test('the stretch is the middle of what plays, in whole seconds, and a label of his own is left out', () => {
  assert.equal(rules.stretchSecond(piece(10)), 12);
  const found = rules.unlabelledStretches([clip([piece(10), piece(10), piece(38, { label: 'Mine' }), piece(20)])]);
  assert.deepEqual(found.map((s) => s.key), [`${SRC}@12`, `${SRC}@22`]);
});

test('the same stretch used in two rows is queued once and read once', async (t) => {
  resetSeen();
  const queue = tmpQueue(t);
  const edits = [{ id: 'a', items: [clip([piece(10), piece(10)])] }, { id: 'b', items: [clip([piece(10)])] }];
  const catalog = fakeCatalog({ edits });
  const watched = await pass.watchBrollLabels({ queue, env: ENV, catalog });
  assert.equal(watched.processed.length, 1);
  let calls = 0;
  const generate = async () => { calls += 1; return { ok: true, json: { words: 'Strands' }, model: 'm' }; };
  const report = await runWith(queue, catalog, { generate });
  assert.equal(calls, 1);
  assert.equal(report.written.length, 1);
  assert.deepEqual(catalog.rows.map((r) => [r.atS, r.state, r.label]), [[12, 'read', 'Strands']]);
  // saved again: nothing more to queue
  assert.equal((await pass.watchBrollLabels({ queue, env: ENV, catalog })).processed.length, 0);
});

test('a cutaway Dane labelled is never read for', async (t) => {
  const queue = tmpQueue(t);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10, { label: 'Mine' })])] }] });
  assert.equal((await pass.watchBrollLabels({ queue, env: ENV, catalog })).processed.length, 0);
});

test('nothing readable is stored, so the stretch is not read again', async (t) => {
  const queue = tmpQueue(t);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10)])] }] });
  await pass.watchBrollLabels({ queue, env: ENV, catalog });
  const report = await runWith(queue, catalog, { generate: async () => ({ ok: true, json: { words: '' } }) });
  assert.equal(report.written[0].state, 'nothing');
  assert.deepEqual(catalog.rows.map((r) => [r.state, r.label]), [['nothing', '']]);
  assert.equal((await pass.watchBrollLabels({ queue, env: ENV, catalog })).processed.length, 0);
});

test('Pause AI on: the job is put back and the door is never called', async (t) => {
  resetSeen();
  const queue = tmpQueue(t);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10)])] }] });
  await pass.watchBrollLabels({ queue, env: ENV, catalog });
  let calls = 0;
  const report = await runWith(queue, catalog, {
    generate: async () => { calls += 1; return { ok: true, json: { words: 'x' } }; },
    pause: async () => ({ ok: true, data: { paused: true } }),
  });
  assert.equal(calls, 0);
  assert.equal(report.paused.length, 1);
  const job = queue.listJobs({ stage: pass.STAGE_BROLL_LABEL })[0];
  assert.equal(job.state, 'pending');
  assert.equal(job.attempts, 0);
  assert.equal(catalog.rows.length, 0);
});

test('a stretch that already has a proposal is completed without a read', async (t) => {
  const queue = tmpQueue(t);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10)])] }] });
  pass.enqueueBrollLabel(queue, { sourceId: SRC, atS: 12 });
  catalog.rows.push({ sourceId: SRC, atS: 12, state: 'read', label: 'Strands' });
  let calls = 0;
  const report = await runWith(queue, catalog, { generate: async () => { calls += 1; return { ok: true, json: { words: 'x' } }; } });
  assert.equal(calls, 0);
  assert.equal(report.kept.length, 1);
});

test('the words are cut to five and cleaned', () => {
  assert.equal(rules.readAnswer({ json: { words: '"One two three four five six seven"' } }).label, 'One two three four five');
  assert.equal(rules.readAnswer({ text: 'None' }).state, 'nothing');
  assert.equal(rules.stretchKey(SRC, 12), `${SRC}@12`);
});

test('the stage is registered as paid and watched', () => {
  const daemon = require('../../workers/studio/daemon.js');
  assert.ok(daemon.STAGE_RUNNERS[pass.STAGE_BROLL_LABEL]);
  assert.ok(daemon.WATCHERS[pass.STAGE_BROLL_LABEL_WATCH]);
  assert.ok(require('../../workers/studio/aiPause.js').PAID_STAGES.includes(pass.STAGE_BROLL_LABEL));
});

test('the catch-up command lists what it would do without --apply and writes nothing', async (t) => {
  const { runBackfill, report } = require('../studio_backfill_broll_labels.cjs');
  const queue = tmpQueue(t);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10), piece(20)])] }] });
  const dry = await runBackfill({ queue, catalog, scope: { projectId: PROJECT } });
  assert.equal(dry.enqueue.length, 2);
  assert.equal(queue.listJobs({ stage: pass.STAGE_BROLL_LABEL }).length, 0);
  assert.match(report(dry), /Would queue 2.*Dry run — nothing was written/s);
  const applied = await runBackfill({ queue, catalog, scope: { projectId: PROJECT }, apply: true });
  assert.equal(applied.enqueued.length, 2);
  const again = await runBackfill({ queue, catalog, scope: { projectId: PROJECT }, apply: true });
  assert.equal(again.enqueue.length, 0, 'the second run queues nothing');
});

test('a stretch whose job is blocked is not queued again, so a failing door is not called forever', async (t) => {
  resetSeen();
  let clockNow = T0;
  const queue = tmpQueue(t, () => clockNow);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10)])] }] });
  let calls = 0;
  const generate = async () => { calls += 1; return { ok: false, code: 'refused', error: 'refused' }; };
  await pass.watchBrollLabels({ queue, env: ENV, catalog });
  // Drive the job to the queue's own limit (the clock moves on an hour a round, past any retry delay).
  for (let i = 0; i < 20 && queue.listJobs({ stage: pass.STAGE_BROLL_LABEL, state: 'blocked' }).length === 0; i += 1) {
    await runWith(queue, catalog, { generate });
    clockNow += 60 * 60 * 1000; // past any retry delay
  }
  const blocked = queue.listJobs({ stage: pass.STAGE_BROLL_LABEL, state: 'blocked' });
  assert.equal(blocked.length, 1, 'the job ends up blocked');
  const callsAtBlock = calls;
  const again = await pass.watchBrollLabels({ queue, env: ENV, catalog, options: { now: () => clockNow } });
  assert.equal(again.processed.length, 0);
  assert.equal(again.skipped.length, 1);
  assert.match(again.skipped[0].why, /blocked/);
  await runWith(queue, catalog, { generate });
  assert.equal(calls, callsAtBlock, 'no further door calls');
});

test('a cutaway whose recording is gone from the catalog is queued once, not every watch', async (t) => {
  const queue = tmpQueue(t);
  const catalog = { ...fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10)])] }] }), getSourceById: async () => ({ ok: false, status: 404, error: 'not found' }) };
  let calls = 0;
  const generate = async () => { calls += 1; return { ok: true, json: { words: 'X' } }; };
  const first = await pass.watchBrollLabels({ queue, env: ENV, catalog });
  assert.equal(first.processed.length, 1);
  await runWith(queue, catalog, { generate });
  const second = await pass.watchBrollLabels({ queue, env: ENV, catalog, options: { now: () => T0 } });
  assert.equal(second.processed.length, 0, 'the second watch queues nothing');
  assert.equal(second.skipped.length, 1);
  assert.equal(calls, 0, 'no picture was read');
});

test('a dropped connection (no_answer) puts the job back; a cut-off reply is not saved as the label', async (t) => {
  const queue = tmpQueue(t);
  const catalog = fakeCatalog({ edits: [{ id: 'a', items: [clip([piece(10)])] }] });
  await pass.watchBrollLabels({ queue, env: ENV, catalog });
  const dropped = await runWith(queue, catalog, { generate: async () => ({ ok: false, code: 'no_answer', error: 'fetch failed' }) });
  assert.equal(dropped.released.length, 1, 'put back with no attempt spent');
  assert.equal(catalog.rows.length, 0);
  const q2 = tmpQueue(t);
  await pass.watchBrollLabels({ queue: q2, env: ENV, catalog });
  const cut = await runWith(q2, catalog, { generate: async () => ({ ok: false, code: 'bad_json', error: 'bad', text: '{"words":"Strands Home' }) });
  assert.equal(cut.failed.length, 1);
  assert.equal(catalog.rows.length, 0, 'the broken text is never kept as a label');
  const q3 = tmpQueue(t);
  await pass.watchBrollLabels({ queue: q3, env: ENV, catalog });
  const ok = await runWith(q3, catalog, { generate: async () => ({ ok: false, code: 'bad_json', error: 'bad', text: '{"words":"Strands", junk' }) });
  assert.equal(ok.written[0].label, 'Strands');
});
