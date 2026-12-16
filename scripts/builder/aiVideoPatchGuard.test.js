'use strict';

/** SC-1068 review: a project member cannot reset a video job's counters through PATCH. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
const updates = [];
stub('lib/observeStore.js', { logUsage: async () => {} });
stub('lib/vendor/fal.js', { generateVideo: async () => ({ jobId: 'j' }), getLROStatus: async () => ({}), cancelLRO: async () => {} });
stub('lib/assetsStore.js', {
  listAssets: async () => ({ ok: true, data: [] }), createAsset: async () => ({ ok: false }),
  updateAsset: async (id, patch) => { updates.push(patch); return { ok: true, data: [{ id, tags: patch.tags || [] }] }; },
  deleteAsset: async () => ({ ok: true }),
  getAssetById: async () => ({ ok: true, data: { id: 7, tags: ['targetDuration:24', 'currentDuration:16', 'promo'] } }),
  rowToAsset: (r) => ({ ...r, tags: r.tags || [] }),
});
const assets = require('../../routes/assets');

function fakeRes() { return { statusCode: 200, body: '', setHeader() {}, end(b) { this.body = b || ''; } }; }
function req(user, body) {
  return { method: 'PATCH', url: '/', headers: { host: 'x' }, socket: { remoteAddress: '10.1.1.1' }, authUser: user, body, projectContext: { project: { id: 'p' }, projects: [{ id: 'p' }] } };
}

test('a plain member cannot set the generation status or job id', async () => {
  updates.length = 0;
  const res = fakeRes();
  await assets.handle(req({ id: 'u1', role: 'user' }, { generationStatus: 'processing' }), res, '/api/assets/7', 'PATCH');
  assert.equal(res.statusCode, 403);
  assert.equal(updates.length, 0);
});

test('a plain member\'s tag edit cannot reset the duration counters', async () => {
  updates.length = 0;
  const res = fakeRes();
  await assets.handle(req({ id: 'u1', role: 'user' }, { tags: ['promo', 'currentDuration:0', 'targetDuration:9999'] }), res, '/api/assets/7', 'PATCH');
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].tags.sort(), ['currentDuration:16', 'promo', 'targetDuration:24']);
});
