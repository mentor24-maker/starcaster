'use strict';

/**
 * SC-971: the saved daily copy of Anthropic's cost report and the read-only
 * address Phoebe calls. What must not go wrong: dollars read wrong (cents),
 * a missing key or an empty table shown as $0, the read token letting the
 * wrong caller in, and the Admin key being used for anything but a GET.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { dailyRows, getAnthropicDailyRows, clearBillingCache } = require('../../lib/anthropicBilling');
const { toDbRow, clampDays } = require('../../lib/anthropicCostStore');
const route = require('../../routes/anthropicCost');

const NOW = Date.parse('2026-12-09T15:00:00Z');
const FINISHED_UNTIL = '2026-12-09T00:00:00.000Z';

const COST = [
  {
    starting_at: '2026-12-08T00:00:00Z', ending_at: '2026-12-09T00:00:00Z',
    results: [
      { amount: '300', description: 'Sonnet input', model: 'claude-sonnet-5-5' },
      { amount: '200', description: 'Sonnet output', model: 'claude-sonnet-5-5' },
      { amount: '50', description: 'Web search' },
    ],
  },
  {
    starting_at: '2026-12-09T00:00:00Z', ending_at: '2026-12-10T00:00:00Z',
    results: [{ amount: '10', description: 'Haiku', model: 'claude-haiku-5-5' }],
  },
];
const USAGE = [{
  starting_at: '2026-12-08T00:00:00Z', ending_at: '2026-12-09T00:00:00Z',
  results: [
    { api_key_id: 'apikey_site', model: 'claude-sonnet-5-5', uncached_input_tokens: 1_000_000, output_tokens: 0 },
    { api_key_id: 'apikey_site', model: 'claude-sonnet-5-5', uncached_input_tokens: 1_000_000, output_tokens: 0 },
    { api_key_id: null, model: 'claude-mystery-9', uncached_input_tokens: 5, output_tokens: 5 },
  ],
}];

test('bill rows: cents become dollars, summed per day and model, today marked unfinished', () => {
  const rows = dailyRows(COST, [], {}, FINISHED_UNTIL).filter((r) => r.source === 'bill');
  const sonnet = rows.find((r) => r.day === '2026-12-08' && r.model.includes('sonnet'));
  assert.equal(sonnet.costUsd, 5, '300 + 200 cents is $5.00, not $500');
  assert.equal(sonnet.finished, true);
  assert.ok(rows.find((r) => r.model === 'Web search'), 'a charge with no model keeps its description');
  assert.equal(rows.find((r) => r.day === '2026-12-09').finished, false);
});

test('usage rows: split by key, named, merged per key+model; an unpriced model is null, never $0', () => {
  const rows = dailyRows([], USAGE, { apikey_site: 'Website' }, FINISHED_UNTIL).filter((r) => r.source === 'usage');
  const site = rows.find((r) => r.apiKeyId === 'apikey_site');
  assert.equal(site.apiKeyName, 'Website');
  assert.equal(site.tokens, 2_000_000);
  assert.ok(site.estimatedUsd > 0);
  const keyless = rows.find((r) => r.apiKeyId === '');
  assert.match(keyless.apiKeyName, /No API key/);
  assert.equal(keyless.estimatedUsd, null);
});

test('no Admin key: not connected, and nothing is fetched', async () => {
  const before = process.env.ANTHROPIC_ADMIN_KEY;
  delete process.env.ANTHROPIC_ADMIN_KEY;
  clearBillingCache();
  let calls = 0;
  const res = await getAnthropicDailyRows({ now: NOW, fetchImpl: async () => { calls++; } });
  if (before !== undefined) process.env.ANTHROPIC_ADMIN_KEY = before;
  assert.deepEqual(res, { ok: true, data: { status: 'not-connected' } });
  assert.equal(calls, 0);
});

test('the pull only ever GETs the three reporting endpoints', async () => {
  const before = process.env.ANTHROPIC_ADMIN_KEY;
  process.env.ANTHROPIC_ADMIN_KEY = 'sk-ant-admin-test';
  const seen = [];
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  const res = await getAnthropicDailyRows({
    now: NOW,
    fetchImpl: async (url, init) => {
      seen.push({ url, method: init.method });
      if (url.includes('/cost_report')) return json({ data: COST, has_more: false });
      if (url.includes('/usage_report/messages')) return json({ data: USAGE, has_more: false });
      return json({ data: [{ id: 'apikey_site', name: 'Website' }], has_more: false });
    },
  });
  if (before === undefined) delete process.env.ANTHROPIC_ADMIN_KEY; else process.env.ANTHROPIC_ADMIN_KEY = before;
  assert.equal(res.ok, true);
  assert.ok(res.data.rows.length > 0);
  assert.equal(seen.length, 3);
  assert.ok(seen.every((c) => c.method === 'GET'));
});

test('store: row shape matches the table, days are clamped', () => {
  const row = toDbRow({ day: '2026-12-08', source: 'bill', model: 'm', apiKeyName: '', costUsd: 5, tokens: 0, estimatedUsd: null, finished: true }, 'T');
  assert.deepEqual(Object.keys(row).sort(), ['api_key_id', 'api_key_name', 'cost_usd', 'day', 'estimated_usd', 'finished', 'model', 'read_at', 'source', 'tokens']);
  assert.equal(row.api_key_id, '');
  assert.equal(clampDays(9999), 90);
  assert.equal(clampDays('nonsense'), 30);
});

function fakeRes() {
  const r = { statusCode: 0, body: null, headers: {} };
  Object.defineProperty(r, 'status', { get: () => r.statusCode });
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = (b) => { try { r.body = JSON.parse(b); } catch { r.body = b; } };
  return r;
}
function fakeReq(auth, url = '/api/anthropic-cost/daily') {
  return { method: 'GET', url, headers: { host: 'localhost', ...(auth ? { authorization: auth } : {}) }, socket: { remoteAddress: '9.9.9.9' } };
}

test('read token: unset -> 503, wrong -> 401, right -> passes the gate', async () => {
  const before = process.env.ANTHROPIC_COST_READ_TOKEN;
  try {
    delete process.env.ANTHROPIC_COST_READ_TOKEN;
    let res = fakeRes();
    await route.handle(fakeReq('Bearer x'), res, '/api/anthropic-cost/daily', 'GET');
    assert.equal(res.status, 503);

    process.env.ANTHROPIC_COST_READ_TOKEN = 'phoebe-secret';
    res = fakeRes();
    await route.handle(fakeReq('Bearer nope'), res, '/api/anthropic-cost/daily', 'GET');
    assert.equal(res.status, 401);
    res = fakeRes();
    await route.handle(fakeReq(), res, '/api/anthropic-cost/daily', 'GET');
    assert.equal(res.status, 401);

    assert.equal(route.hasReadToken(fakeReq('Bearer phoebe-secret')), true);
    assert.equal(route.hasReadToken(fakeReq('Bearer phoebe-secre')), false);
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_COST_READ_TOKEN; else process.env.ANTHROPIC_COST_READ_TOKEN = before;
  }
});

test('the daily pull refuses anyone who is not the scheduler', async () => {
  const res = fakeRes();
  await route.handle(fakeReq(), res, '/api/anthropic-cost/refresh', 'GET');
  assert.equal(res.status, 403);
});

// ---- rework (review of PR #1153) ----

const supabase = require('../../lib/supabase');
const store = require('../../lib/anthropicCostStore');

test('listRows pages past the 1,000-row cap and stops on a short page', async () => {
  const real = supabase.sbQuery;
  const total = 2350;
  const calls = [];
  supabase.sbQuery = async (req) => {
    const offset = Number(/offset=(\d+)/.exec(req.query)[1]);
    const limit = Number(/limit=(\d+)/.exec(req.query)[1]);
    calls.push(offset);
    const n = Math.max(0, Math.min(1000, total - offset, limit));
    return { ok: true, status: 200, data: Array.from({ length: n }, (_, i) => ({ i: offset + i })) };
  };
  try {
    const res = await store.listRows(90, NOW);
    assert.equal(res.ok, true);
    assert.equal(res.data.rows.length, total, 'every row comes back, not the first 1,000');
    assert.deepEqual(calls, [0, 1000, 2000]);
  } finally { supabase.sbQuery = real; }
});

test('listRows: a failed page is an error, never a short answer', async () => {
  const real = supabase.sbQuery;
  let n = 0;
  supabase.sbQuery = async () => (n++ === 0
    ? { ok: true, status: 200, data: Array.from({ length: 1000 }, () => ({})) }
    : { ok: false, status: 500, error: 'boom' });
  try {
    const res = await store.listRows(30, NOW);
    assert.equal(res.ok, false);
  } finally { supabase.sbQuery = real; }
});

test('names unreadable: rows carry no name and the upsert leaves the column out', async () => {
  const before = process.env.ANTHROPIC_ADMIN_KEY;
  process.env.ANTHROPIC_ADMIN_KEY = 'sk-ant-admin-test';
  clearBillingCache();
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  const res = await getAnthropicDailyRows({
    now: NOW,
    fetchImpl: async (url) => {
      if (url.includes('/cost_report')) return json({ data: COST, has_more: false });
      if (url.includes('/usage_report/messages')) return json({ data: USAGE, has_more: false });
      return { ok: false, status: 429, json: async () => ({}), text: async () => 'slow down' };
    },
  });
  if (before === undefined) delete process.env.ANTHROPIC_ADMIN_KEY; else process.env.ANTHROPIC_ADMIN_KEY = before;
  assert.equal(res.ok, true);
  assert.ok(res.data.keyNamesError, 'the failure is reported beside the rows');
  const site = res.data.rows.find((r) => r.apiKeyId === 'apikey_site');
  assert.equal(site.apiKeyName, null);

  const real = supabase.sbQuery;
  const bodies = [];
  supabase.sbQuery = async (req) => { bodies.push(req.body); return { ok: true, status: 200 }; };
  try {
    const saved = await store.saveRows(res.data.rows, 'T');
    assert.equal(saved.ok, true);
    const siteBody = bodies.flat().find((b) => b.api_key_id === 'apikey_site');
    assert.equal('api_key_name' in siteBody, false, 'a saved name is never overwritten with blank');
    const keyless = bodies.flat().find((b) => b.source === 'usage' && b.api_key_id === '');
    assert.match(keyless.api_key_name, /No API key/);
  } finally { supabase.sbQuery = real; }
});

test('right token drives handle() end to end with a stubbed store', async () => {
  const before = process.env.ANTHROPIC_COST_READ_TOKEN;
  const real = supabase.sbQuery;
  process.env.ANTHROPIC_COST_READ_TOKEN = 'phoebe-secret';
  supabase.sbQuery = async () => ({ ok: true, status: 200, data: [{ day: '2026-12-08', read_at: '2026-12-09T01:00:00Z' }] });
  try {
    const res = fakeRes();
    await route.handle(fakeReq('Bearer phoebe-secret'), res, '/api/anthropic-cost/daily', 'GET');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.rows.length, 1);
    assert.equal(res.body.data.lastReadAt, '2026-12-09T01:00:00Z');
  } finally {
    supabase.sbQuery = real;
    if (before === undefined) delete process.env.ANTHROPIC_COST_READ_TOKEN; else process.env.ANTHROPIC_COST_READ_TOKEN = before;
  }
});

test('tenant admins are denied /api/anthropic-cost like /api/observe', () => {
  const { PROJECT_ADMIN_SESSION_DENY_PREFIXES } = require('../../lib/projectAdminApiAuth');
  assert.ok(PROJECT_ADMIN_SESSION_DENY_PREFIXES.includes('/api/anthropic-cost'));
});
