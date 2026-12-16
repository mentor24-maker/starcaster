'use strict';

/**
 * When the database does not answer the "does this table have tenant columns?"
 * question, the scoped helpers refuse the request. They never run it without
 * its client filter (SC-1058).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let probeResult;
let calls = 0;
const supabaseFile = require.resolve(path.join('../..', 'lib/supabase.js'));
require.cache[supabaseFile] = {
  id: supabaseFile, filename: supabaseFile, loaded: true,
  exports: { sbQuery: async () => { calls += 1; return probeResult; } },
};
const scope = require('../../lib/projectScope.js');
const SCOPE = { projectId: 'proj_a', userId: 'u1' };

function fresh(result) { probeResult = result; }

test('a 502 probe makes a scoped list refuse', async () => {
  fresh({ ok: false, status: 502, error: 'bad gateway' });
  await assert.rejects(scope.scopedListQuery('t_list', 'select=*', SCOPE), (e) => e.status === 503);
});

test('a 502 probe makes a scoped by-id query refuse', async () => {
  fresh({ ok: false, status: 502, error: 'bad gateway' });
  await assert.rejects(scope.scopedIdQuery('t_id', 'id=eq.1', SCOPE), (e) => e.status === 503);
});

test('a 502 probe makes a scoped insert refuse', async () => {
  fresh({ ok: false, status: 502, error: 'bad gateway' });
  await assert.rejects(scope.scopedInsertRow('t_ins', { a: 1 }, SCOPE), (e) => e.status === 503);
});

test('the refusal is not cached: the next call asks again and can succeed', async () => {
  fresh({ ok: false, status: 502, error: 'x' });
  await assert.rejects(scope.scopedListQuery('t_retry', 'select=*', SCOPE));
  fresh({ ok: true, status: 200, data: [] });
  const q = await scope.scopedListQuery('t_retry', 'select=*', SCOPE);
  assert.match(q, /project_id\.eq\.proj_a/);
});

test('a definite "no such column" answer still runs unscoped', async () => {
  fresh({ ok: false, status: 400, error: 'column project_id does not exist' });
  assert.equal(await scope.scopedListQuery('t_none', 'select=*', SCOPE), 'select=*');
  assert.deepEqual(await scope.scopedInsertRow('t_none', { a: 1 }, SCOPE), { a: 1 });
});

test('the boolean view counts an unanswered probe as no', async () => {
  fresh({ ok: false, status: 502, error: 'x' });
  assert.equal(await scope.supportsProjectColumns('t_bool'), false);
});
