'use strict';

/** SC-1068 review round 2: who POLLS a video job must not decide whether it is failed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
const updates = [];
let generated = 0;
stub('lib/observeStore.js', { logUsage: async () => {} });
stub('lib/vendor/fal.js', {
  generateVideo: async () => { generated += 1; return { jobId: `next-${generated}` }; },
  getLROStatus: async () => ({ done: true, response: { videos: [{ bytesBase64Encoded: 'AAAA' }] } }),
  cancelLRO: async () => {},
});
stub('lib/assetsStore.js', {
  listAssets: async () => ({ ok: true, data: [] }), createAsset: async () => ({ ok: false }),
  updateAsset: async (id, patch) => { updates.push(patch); return { ok: true, data: [{ id, ...patch }] }; },
  deleteAsset: async () => ({ ok: true }),
  getAssetById: async () => ({ ok: true, data: { id: 7, assetName: 'v', generationStatus: 'processing', generationJobId: 'j1', comments: 'p', tags: ['targetDuration:24', 'currentDuration:0'] } }),
  rowToAsset: (r) => ({ ...r, tags: r.tags || [] }),
});
const assets = require('../../routes/assets');

function fakeRes() { return { statusCode: 200, body: '', setHeader() {}, end(b) { this.body = b || ''; } }; }
function poll(user) {
  return { method: 'GET', url: '/api/assets/generate/status?id=7', headers: { host: 'x' }, socket: { remoteAddress: '10.2.2.2' }, authUser: user, projectContext: { project: { id: 'p' }, projects: [{ id: 'p' }] } };
}

test('a plain member polling an admin\'s job still extends it and never fails it', async () => {
  updates.length = 0; generated = 0;
  const res = fakeRes();
  await assets.handle(poll({ id: 'u1', role: 'user' }), res, '/api/assets/generate/status', 'GET');
  assert.equal(generated, 1);
  assert.ok(!updates.some((u) => u.generationStatus === 'failed'));
  assert.ok(updates.some((u) => u.generationStatus === 'processing'));
});

test('when the per-minute limit holds an extend back, the job stays processing and nothing is written', async () => {
  // the first test used one of the three; spend the rest
  for (let i = 0; i < 5; i++) await assets.handle(poll({ id: 'u1', role: 'user' }), fakeRes(), '/api/assets/generate/status', 'GET');
  updates.length = 0; const before = generated;
  const res = fakeRes();
  await assets.handle(poll({ id: 'u1', role: 'user' }), res, '/api/assets/generate/status', 'GET');
  assert.equal(generated, before);
  assert.equal(updates.length, 0);
  assert.ok(!/failed/.test(res.body));
});
