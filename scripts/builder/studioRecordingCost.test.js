'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { costByRecording, callOf } = require('../../lib/studioRecordingCost');
const { readRecordingCosts, nameRecordings, FIRST_POSSIBLE } = require('../../lib/studioRecordingCostStore');
const { generate, AI_PROVIDERS } = require('../../lib/aiClient');
const { writeYoutubeCopy } = require('../../workers/studio/youtubeCopy');
const { recutFromNote } = require('../../workers/studio/recut');
const { scoreMoments } = require('../../workers/studio/moments');

const row = (source, model, extra = {}) => ({
  provider: 'anthropic',
  created_at: '2026-12-10T10:00:00Z',
  metadata: { model, feature: 'studio_reel_moments', source_id: source, prompt_tokens: 1000000, completion_tokens: 0, cached_tokens: 0 },
  ...extra,
});

test('the cost of a recording is the sum of its rows; unpriced is counted, never $0', () => {
  const one = costByRecording([row('A', 'claude-sonnet-5-5')]).bySource.a.costUsd;
  assert.ok(one > 0);
  const { bySource } = costByRecording([
    row('a', 'claude-sonnet-5-5'),
    row('a', 'claude-sonnet-5-5', { created_at: '2026-12-09T09:00:00Z' }),
    row('a', 'mystery-model'),
    row('b', 'mystery-model'),
    row('', 'claude-sonnet-5-5', { created_at: '2026-01-01T00:00:00Z' }),
  ]);
  assert.deepStrictEqual([bySource.a.calls, bySource.a.unpricedCalls], [3, 1]);
  assert.strictEqual(bySource.a.costUsd, one * 2);
  assert.strictEqual(bySource.a.items.filter((c) => c.costUsd === null).length, 1);
  assert.strictEqual(bySource.b.items[0].costUsd, null);
  const noTokens = row('c', 'claude-sonnet-5-5');
  noTokens.metadata.tokens_known = false;
  assert.strictEqual(costByRecording([noTokens]).bySource.c.items[0].costUsd, null);
});

test('a cutaway-naming call is listed as "Cutaway name" with its price', () => {
  const r = row('a', 'claude-sonnet-5-5');
  r.metadata.feature = 'studio_broll_label';
  assert.strictEqual(callOf(r).step, 'Cutaway name');
  const item = costByRecording([r]).bySource.a.items[0];
  assert.strictEqual(item.step, 'Cutaway name');
  assert.ok(item.costUsd > 0);
});

test('the read is one project’s tagged rows, and a refusal is not an empty answer', async () => {
  let asked = '';
  const ok = await readRecordingCosts({ projectId: 'p1' }, { query: async (q) => { asked = q.query; return { ok: true, data: [row('a', 'claude-sonnet-5-5')] }; } });
  assert.strictEqual(ok.data.bySource.a.calls, 1);
  assert.match(asked, /project_id=eq\.p1/);
  assert.match(asked, /metadata->>source_id=not\.is\.null/);
  const bad = await readRecordingCosts({ projectId: 'p1' }, { query: async () => ({ ok: false, status: 503, error: 'down' }) });
  assert.deepStrictEqual([bad.ok, bad.error], [false, 'down']);
  assert.strictEqual((await readRecordingCosts({})).ok, false);
});

test('tracking dates from its start, and pages follow the last row, not an offset', async () => {
  const asked = [];
  const full = Array.from({ length: 1000 }, (_, i) => row('a', 'claude-sonnet-5-5', { id: 2000 - i }));
  const res = await readRecordingCosts({ projectId: 'p1' }, {
    query: async (q) => { asked.push(q.query); return { ok: true, data: asked.length === 1 ? full : [] }; },
  });
  assert.strictEqual(res.data.since, FIRST_POSSIBLE);
  assert.strictEqual(res.data.truncated, false);
  assert.doesNotMatch(asked[1], /offset=/);
  assert.match(asked[1], /or=\(created_at\.lt\.2026-12-10T10%3A00%3A00Z,and\(created_at\.eq\.[^,]+,id\.lt\.1001\)\)/);
});

test('the Observe rows get file names, and keep their row when the names cannot be read', async () => {
  const list = [{ sourceId: 'a', calls: 1 }];
  const named = await nameRecordings(list, {}, { listSources: async () => ({ ok: true, data: [{ id: 'A', localPath: '/x/clip.MOV' }] }) });
  assert.strictEqual(named[0].fileName, 'clip.MOV');
  const unnamed = await nameRecordings(list, {}, { listSources: async () => ({ ok: false }) });
  assert.deepStrictEqual([unnamed.length, unnamed[0].fileName], [1, '']);
});

test('the AI door hands the recording to the meter', async () => {
  const recorded = [];
  const res = await generate({ feature: 'studio_recut', messages: 'hi', subject: { sourceId: 's1', editId: 'e1' } }, {
    order: async () => ({ providers: [AI_PROVIDERS.anthropic] }),
    getKey: () => 'k',
    fetchImpl: async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 }),
    recordUsage: async (args) => { recorded.push(args); },
    noticeStore: null,
    noticeMemory: new Map(),
  });
  assert.ok(res.ok, res.error);
  assert.deepStrictEqual(recorded[0].subject, { sourceId: 's1', editId: 'e1' });
});

test('each of the three paid steps sends its recording to the door', async () => {
  const sent = [];
  const stop = async (options) => { sent.push(options.subject); return { ok: false, code: 'no_provider', error: 'stop' }; };
  const words = [{ start: 0, end: 30, word: 'hello' }];
  const subject = { sourceId: 's1', editId: 'e1' };

  await writeYoutubeCopy({ brief: 'notes', said: words, kind: 'full' }, { door: stop, subject });
  await recutFromNote({ kind: 'full', note: 'shorter', keepRanges: [], words, marks: [], durationS: 30 },
    { query: async (_s, _u, options) => stop(options), subject });
  await scoreMoments({ words, marks: [], durationS: 30, brief: { text: 'notes', fingerprint: 'f' } },
    { query: async (_s, _u, options) => stop(options), subject });

  assert.deepStrictEqual(sent, [subject, subject, subject]);
});
