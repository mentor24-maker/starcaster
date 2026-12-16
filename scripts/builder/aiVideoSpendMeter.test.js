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

test('video spend is added even when Anthropic\'s bill answers', async () => {
  const { readSpend } = require('../../lib/aiSpendAlarm');
  const now = Date.parse('2026-12-16T15:00:00Z');
  const { reading } = await readSpend({
    now,
    readBill: async () => ({ ok: true, data: { status: 'ok', byDay: [], today: { costUsd: 1, byModel: [], byKey: null } } }),
    readMeter: async () => ({ ok: true, data: { byDay: { '2026-12-16': { byFeature: { video_generation: 1.5 } } } } }),
  });
  assert.equal(reading.source, 'bill');
  assert.equal(reading.todayUsd, 2.5);
});

test('a video read that fails in bill mode is named, not counted as none', async () => {
  const { readSpend } = require('../../lib/aiSpendAlarm');
  const { reading } = await readSpend({
    now: Date.parse('2026-12-16T15:00:00Z'),
    readBill: async () => ({ ok: true, data: { status: 'ok', byDay: [], today: { costUsd: 1, byModel: [], byKey: null } } }),
    readMeter: async () => ({ ok: false, error: 'down' }),
  });
  assert.equal(reading.todayUsd, 1);
  assert.ok(reading.caveats.some((c) => /Video job spend could not be read/.test(c)));
});

test('when the bill answers, only the video rows are read (not the whole token meter)', async () => {
  const { getVideoSpendByDay } = require('../../lib/observeStore');
  videoRead = { ok: true, data: [{ created_at: '2026-12-16T01:00:00Z' }] };
  const r = await getVideoSpendByDay('2026-12-10T00:00:00Z');
  assert.equal(r.data.byDay['2026-12-16'].byFeature.video_generation, 0.5);
});
