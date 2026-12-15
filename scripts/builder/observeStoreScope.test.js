'use strict';

/**
 * One client's Observe screens show only that client's rows (SC-1031).
 * observe_usage_logs and observe_page_views have project_id but no
 * owner_user_id, so the generic scope probe never filtered them. The three
 * reads now filter explicitly; no project in scope means no rows and no query.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const calls = [];
const supabaseFile = require.resolve(path.join('../..', 'lib/supabase.js'));
const real = require(supabaseFile);
require.cache[supabaseFile].exports = {
  ...real,
  sbQuery: async (req) => { calls.push(req); return { ok: true, data: [] }; },
};
const { getUsageAnalytics, getAiSpendSummary, listPageViews } = require('../../lib/observeStore');

const reads = {
  usage: (scope) => getUsageAnalytics(scope),
  spend: (scope) => getAiSpendSummary(100, scope),
  views: (scope) => listPageViews(100, scope),
};

for (const [name, read] of Object.entries(reads)) {
  test(`${name}: a scoped read carries the project filter and no or= fallback`, async () => {
    calls.length = 0;
    const res = await read({ projectId: 'proj a/1' });
    assert.equal(res.ok, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].query, /(^|&)project_id=eq\.proj%20a%2F1(&|$)/);
    assert.doesNotMatch(calls[0].query, /(^|&)or=/);
  });

  test(`${name}: no project means no rows and no database call`, async () => {
    for (const scope of [null, {}, { projectId: '  ' }]) {
      calls.length = 0;
      const res = await read(scope);
      assert.equal(res.ok, true);
      assert.equal(calls.length, 0);
    }
  });
}

// The Mini's OpenClaw rows have no project: the owner sees them through one
// platform-wide read, everyone else never gets them and never a false zero.
const { getMiniJobSpend } = require('../../lib/observeStore');
const { listAiJobs } = require('../../lib/aiJobs');

test('mini jobs: an owner reads OpenClaw rows platform-wide, no project filter', async () => {
  calls.length = 0;
  const res = await getMiniJobSpend(true);
  assert.equal(res.ok, true);
  assert.equal(res.visible, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].query, /(^|&)provider=eq\.openclaw(&|$)/);
  assert.doesNotMatch(calls[0].query, /project_id=/);
});

test('mini jobs: a non-owner makes no call and sees no rows', async () => {
  calls.length = 0;
  const res = await getMiniJobSpend(false);
  assert.deepEqual(res, { ok: true, visible: false, byJob: [] });
  assert.equal(calls.length, 0);
});

test('mini jobs: hidden jobs say owner-only, never zero calls', () => {
  const jobs = listAiJobs([], [], { miniVisible: false });
  const metered = jobs.filter((j) => j.machine === 'Mac Mini' && j.metered);
  assert.ok(metered.length > 0);
  for (const j of metered) {
    assert.equal(j.usage, null);
    assert.match(j.meterNote, /owner only/);
  }
});

test('mini jobs: an owner still counts an OpenClaw row with no project', () => {
  const row = { job: 'starcaster:reddit-watch', calls: 3, failedCalls: 0, unpricedCalls: 0, costUsd: 0.5, last24h: { calls: 1, costUsd: 0.1, unpricedCalls: 0 }, last7d: { calls: 3, costUsd: 0.5, unpricedCalls: 0 } };
  const jobs = listAiJobs([], [row], { miniVisible: true });
  const watch = jobs.find((j) => j.id === 'reddit-watch');
  assert.equal(watch.usage.calls, 3);
});
