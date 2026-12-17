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
