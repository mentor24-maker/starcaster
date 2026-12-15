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
