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
  const row = toDbRow({ day: '2026-12-08', source: 'bill', model: 'm', costUsd: 5, tokens: 0, estimatedUsd: null, finished: true }, 'T');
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
