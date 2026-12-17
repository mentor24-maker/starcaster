'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1085: a person removed from a project must not get it back.
 *
 * listProjectsForUser has a recovery path that re-adds every project the user
 * created. It is meant for projects whose membership row is missing entirely,
 * but it also fired for a removed creator (inactive row), handing them owner
 * access again.
 */

const supabasePath = require.resolve('../../lib/supabase.js');
const storePath = require.resolve('../../lib/projectsStore.js');

function loadStore(membershipRows) {
  const projectRow = { id: 'proj_1', name: 'Client', created_by_user_id: 'creator', created_at: '2026-01-01T00:00:00Z' };
  const fake = {
    isConfigured: () => true,
    sbQuery: async ({ table, query }) => {
      if (table.includes('member')) return { ok: true, status: 200, data: membershipRows };
      if (String(query).includes('created_by_user_id=eq.creator')) return { ok: true, status: 200, data: [projectRow] };
      if (String(query).includes('id=eq.proj_1')) return { ok: true, status: 200, data: [projectRow] };
      return { ok: true, status: 200, data: [] };
    },
  };
  delete require.cache[storePath];
  require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: { ...require(supabasePath), ...fake } };
  return require(storePath);
}

test('a removed creator does not get the project back', async () => {
  const store = loadStore([{ project_id: 'proj_1', user_id: 'creator', role: 'owner', status: 'inactive' }]);
  const res = await store.listProjectsForUser('creator');
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.map((p) => p.id), []);
});

test('an active creator still has the project', async () => {
  const store = loadStore([{ project_id: 'proj_1', user_id: 'creator', role: 'owner', status: 'active' }]);
  const res = await store.listProjectsForUser('creator');
  assert.deepEqual(res.data.map((p) => p.id), ['proj_1']);
});

test('recovery still works when the creator has no membership row at all', async () => {
  const store = loadStore([]);
  const res = await store.listProjectsForUser('creator');
  assert.deepEqual(res.data.map((p) => p.id), ['proj_1']);
  assert.equal(res.data[0].membership.role, 'owner');
});
