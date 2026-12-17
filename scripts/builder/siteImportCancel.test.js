'use strict';

// SC-1110: a Cancel pressed while the import worker is inside a stage must
// survive the stage saving its own output into `checkpoints`.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const supabasePath = require.resolve(path.join(root, 'lib', 'supabase.js'));
const real = require(supabasePath);

let row;
function fakeSbQuery({ method, body }) {
  if (method === 'PATCH') {
    row = { ...row, ...body };
    return { ok: true, status: 200, data: [row] };
  }
  return { ok: true, status: 200, data: [row] };
}
require.cache[supabasePath].exports = { ...real, sbQuery: fakeSbQuery, isConfigured: () => true };
const store = require(path.join(root, 'lib', 'siteImportStore.js'));

test('a cancel pressed during a stage is kept when the stage saves its checkpoint', async () => {
  row = { id: 'simp_1', project_id: 'p1', source_url: 'https://x.test', status: 'capturing', checkpoints: {} };
  // The worker read the job at the start of the stage…
  const staleCopy = (await store.getJob('simp_1')).data;
  // …Cancel lands while the stage runs…
  assert.equal((await store.mergeCheckpoints('simp_1', () => ({ cancelRequested: true }))).ok, true);
  // …and the stage saves its output.
  const saved = await store.mergeCheckpoints(staleCopy.id, () => ({ capture: { at: 'now', blobPath: 'b' } }));
  assert.equal(saved.ok, true);
  assert.equal(row.checkpoints.cancelRequested, true);
  assert.equal(row.checkpoints.capture.blobPath, 'b');
});

test('cancel does not wipe a stage checkpoint saved after the cancel request read the job', async () => {
  row = { id: 'simp_1', project_id: 'p1', source_url: 'https://x.test', status: 'capturing', checkpoints: {} };
  await store.mergeCheckpoints('simp_1', () => ({ capture: { blobPath: 'b' } }));
  await store.mergeCheckpoints('simp_1', () => ({ cancelRequested: true }));
  assert.equal(row.checkpoints.capture.blobPath, 'b');
  assert.equal(row.checkpoints.cancelRequested, true);
});

// ---- The worker's own code path (lib/siteImportCancel.js, which the worker calls) ----

const cancel = require(path.join(root, 'lib', 'siteImportCancel.js'));

// A store whose reads return a COPY, like the real one: whoever read before a
// write does not see it.
function memoryStore(initial) {
  const state = { row: structuredClone(initial) };
  const api = {
    state,
    getJob: async () => ({ ok: true, status: 200, data: structuredClone(state.row) }),
    updateJob: async (_id, patch) => {
      state.row = { ...state.row, ...patch };
      return { ok: true, status: 200, data: structuredClone(state.row) };
    },
    mergeCheckpoints: async (id, change) => {
      const cur = state.row.checkpoints || {};
      return api.updateJob(id, { checkpoints: { ...cur, ...(change(cur) || {}) } });
    },
  };
  return api;
}

const newJob = () => ({ id: 'simp_2', status: 'queued', checkpoints: {} });

test('worker: Cancel pressed during capture ends the job as cancelled even though the stage then saves', async () => {
  const store = memoryStore(newJob());
  const ran = [];
  const stages = [
    {
      name: 'capture',
      run: async (job) => {
        // Cancel lands (the route's own write) while the stage is running…
        await store.mergeCheckpoints(job.id, () => ({ cancelRequested: true }));
        // …then the stage saves its output from the copy it read at its start.
        const saved = await cancel.saveStageCheckpoint(store, job.id, 'capture', { blobPath: 'b' }, () => 'now');
        return saved.data;
      },
    },
    { name: 'assets', run: async () => { ran.push('assets'); } },
  ];
  const outcome = await cancel.runStages({
    store,
    job: (await store.getJob()).data,
    stages,
    refresh: async () => (await store.getJob()).data,
    enter: async (j) => j,
    run: (j, stage) => stage.run(j),
  });
  assert.equal(outcome.cancelled, true);
  assert.deepEqual(ran, [], 'the next stage must not start');
  assert.equal(store.state.row.checkpoints.capture.blobPath, 'b', 'the stage output is kept too');
  await cancel.markCancelled(store, 'simp_2', () => 't');
  assert.equal(store.state.row.status, 'failed');
  assert.equal(store.state.row.error, 'Cancelled by operator');
});

test('worker: Cancel pressed during the only stage run (--stage) still ends the job as cancelled', async () => {
  const store = memoryStore(newJob());
  const outcome = await cancel.runStages({
    store,
    job: (await store.getJob()).data,
    stages: [{ name: 'capture' }],
    refresh: async () => (await store.getJob()).data,
    enter: async (j) => j,
    run: async (j) => {
      await store.mergeCheckpoints(j.id, () => ({ cancelRequested: true }));
      return j;
    },
  });
  assert.equal(outcome.cancelled, true);
});

test('worker: with no Cancel every stage runs', async () => {
  const store = memoryStore(newJob());
  const ran = [];
  const outcome = await cancel.runStages({
    store,
    job: (await store.getJob()).data,
    stages: [{ name: 'a' }, { name: 'b' }],
    refresh: async () => (await store.getJob()).data,
    enter: async (j) => j,
    run: async (j, stage) => { ran.push(stage.name); return j; },
  });
  assert.equal(outcome.cancelled, false);
  assert.deepEqual(ran, ['a', 'b']);
});
