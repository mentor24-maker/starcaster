'use strict';

/** Paid video jobs reach the number the spend alarm reads (SC-1068). */

const test = require('node:test');
const assert = require('node:assert/strict');

const file = require.resolve('../../lib/supabase');
let videoRead = { ok: true, data: [{ created_at: '2026-12-16T01:00:00Z' }, { created_at: '2026-12-16T02:00:00Z' }] };
require.cache[file] = {
  id: file, filename: file, loaded: true,
  exports: {
    tableConfig: () => ({ observeUsageLogs: 'u' }),
    sbQuery: async (q) => (q.query.includes('fal_ai') ? videoRead : { ok: true, data: [] }),
  },
};
const { getMeteredSpendByDay } = require('../../lib/observeStore');

test('each video job is counted in the day it ran', async () => {
  const r = await getMeteredSpendByDay('2026-12-10T00:00:00Z');
  assert.equal(r.ok, true);
  assert.equal(r.data.byDay['2026-12-16'].costUsd, 1);
  assert.equal(r.data.byDay['2026-12-16'].byFeature.video_generation, 1);
});

test('video rows that cannot be read are named, never counted as none', async () => {
  videoRead = { ok: false, error: { message: 'down' } };
  const r = await getMeteredSpendByDay('2026-12-10T00:00:00Z');
  assert.match(r.data.videoNote, /could not be read/);
});
