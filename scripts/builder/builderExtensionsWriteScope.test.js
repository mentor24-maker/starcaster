'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Extensions are READ and LAUNCHED by every project, but only EDITED or DELETED
 * by the project that created them. Built-ins (default slugs, or no project_id) cannot be changed
 * by any client. See the note above updateExtension in the store.
 */

const supabasePath = require.resolve('../../lib/supabase.js');
const storePath = require.resolve('../../lib/builderExtensionsStore.js');

const BUILT_IN = { id: 1, slug: 'icon-builder', name: 'Icon Builder', project_id: null, usage_count: 4 };
const A_OWN = { id: 10, slug: 'a-ext', name: 'A ext', project_id: 'proj_a', summary: 'old' };
const A_CHILD = { id: 11, slug: 'a-child', name: 'A child', project_id: 'proj_a', parent_id: 10 };
const B_CHILD = { id: 12, slug: 'b-child', name: 'B child', project_id: 'proj_b', parent_id: 10 };

function load(rows) {
  const calls = [];
  const fakeSupabase = {
    sbQuery: async (options) => {
      calls.push(options);
      const method = options.method || 'GET';
      const query = String(options.query || '');
      const idMatch = query.match(/(?:^|&)id=eq\.(\d+)/);
      if (method === 'GET') {
        const parentGet = query.match(/(?:^|&)parent_id=eq\.(\d+)/);
        let found = idMatch ? rows.filter((r) => String(r.id) === idMatch[1]) : rows;
        if (parentGet) found = found.filter((r) => String(r.parent_id) === parentGet[1]);
        return { ok: true, status: 200, data: found };
      }
      if (method === 'PATCH' || method === 'DELETE') {
        const projMatch = query.match(/project_id=eq\.([^&]+)/);
        const parentMatch = query.match(/parent_id=eq\.(\d+)/);
        let hit = rows;
        if (idMatch) hit = hit.filter((r) => String(r.id) === idMatch[1]);
        if (parentMatch) hit = hit.filter((r) => String(r.parent_id) === parentMatch[1]);
        if (projMatch) hit = hit.filter((r) => r.project_id === decodeURIComponent(projMatch[1]));
        return { ok: true, status: 200, data: hit.map((r) => ({ ...r, ...(options.body || {}) })) };
      }
      return { ok: true, status: 200, data: [] };
    },
    tableConfig: () => ({ builderExtensions: 'builder_extensions' }),
  };
  const real = require.cache[supabasePath];
  require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: fakeSupabase };
  delete require.cache[storePath];
  const store = require(storePath);
  const restore = () => {
    if (real) require.cache[supabasePath] = real;
    else delete require.cache[supabasePath];
    delete require.cache[storePath];
  };
  return { store, calls, restore };
}

const writes = (calls) => calls.filter((c) => c.method && c.method !== 'GET');
const input = { name: 'X', extensionType: 'tool', status: 'active' };

test('a project edits its own custom extension', async () => {
  const { store, calls, restore } = load([A_OWN]);
  try {
    const res = await store.updateExtension(10, input, { projectId: 'proj_a' });
    assert.equal(res.ok, true);
    const patch = writes(calls)[0];
    assert.match(patch.query, /id=eq\.10/);
    assert.match(patch.query, /project_id=eq\.proj_a/, 'the write must filter on project too');
  } finally { restore(); }
});

test("another project's extension: edit is 404 and nothing is written", async () => {
  const { store, calls, restore } = load([A_OWN]);
  try {
    const res = await store.updateExtension(10, input, { projectId: 'proj_b' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 404);
    assert.equal(writes(calls).length, 0, 'no write may reach the database');
  } finally { restore(); }
});

test("another project's extension: delete is 404 and nothing is written", async () => {
  const { store, calls, restore } = load([A_OWN, A_CHILD]);
  try {
    const res = await store.deleteExtension(10, { projectId: 'proj_b' });
    assert.equal(res.status, 404);
    assert.equal(writes(calls).length, 0);
  } finally { restore(); }
});

test('a caller with no project cannot edit a custom extension', async () => {
  const { store, calls, restore } = load([A_OWN]);
  try {
    const res = await store.updateExtension(10, input, null);
    assert.equal(res.status, 404);
    assert.equal(writes(calls).length, 0);
  } finally { restore(); }
});

test('built-in extensions: edit and delete are 403 for every project', async () => {
  const { store, calls, restore } = load([BUILT_IN]);
  try {
    for (const scope of [{ projectId: 'proj_a' }, null]) {
      const u = await store.updateExtension(1, input, scope);
      const d = await store.deleteExtension(1, scope);
      assert.equal(u.status, 403);
      assert.equal(d.status, 403);
      assert.match(u.error, /built-in/);
    }
    assert.equal(writes(calls).length, 0);
  } finally { restore(); }
});

test('a default slug stamped with a client project is still built-in: 403 even for its owner', async () => {
  // Production backfilled the seeded defaults with a client project_id.
  const stamped = { id: 2, slug: 'icon-builder', name: 'Icon Builder', project_id: 'proj_a' };
  const { store, calls, restore } = load([stamped]);
  try {
    for (const scope of [{ projectId: 'proj_a' }, { projectId: 'proj_b' }]) {
      assert.equal((await store.updateExtension(2, input, scope)).status, 403);
      assert.equal((await store.deleteExtension(2, scope)).status, 403);
    }
    assert.equal(writes(calls).length, 0);
  } finally { restore(); }
});

test("deleting a project's extension is refused while another project's child hangs under it", async () => {
  const { store, calls, restore } = load([A_OWN, A_CHILD, B_CHILD]);
  try {
    const res = await store.deleteExtension(10, { projectId: 'proj_a' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
    assert.match(res.error, /another site's extension/);
    assert.equal(writes(calls).length, 0, 'nothing may be deleted or un-parented');
  } finally { restore(); }
});

test("deleting a project's extension is refused while a built-in hangs under it, even one stamped with the same project", async () => {
  const parent = { id: 4, slug: 'asset-manager', name: 'Asset Manager', project_id: 'proj_a' };
  const builtInKid = { id: 5, slug: 'icon-builder', name: 'Icon Builder', project_id: 'proj_a', parent_id: 4 };
  const { store, calls, restore } = load([parent, builtInKid]);
  try {
    const res = await store.deleteExtension(4, { projectId: 'proj_a' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
    assert.equal(writes(calls).length, 0, 'nothing may be deleted or un-parented');
  } finally { restore(); }
});

test("deleting a project's extension un-parents its own children", async () => {
  const { store, calls, restore } = load([A_OWN, A_CHILD]);
  try {
    const res = await store.deleteExtension(10, { projectId: 'proj_a' });
    assert.equal(res.ok, true);
    const childPatch = writes(calls).find((c) => c.method === 'PATCH');
    assert.match(childPatch.query, /parent_id=eq\.10/);
    assert.match(childPatch.query, /project_id=eq\.proj_a/);
    const del = writes(calls).find((c) => c.method === 'DELETE');
    assert.match(del.query, /project_id=eq\.proj_a/);
  } finally { restore(); }
});

test('launching a built-in or another project\'s extension writes only the counter fields', async () => {
  for (const row of [BUILT_IN, A_OWN]) {
    const { store, calls, restore } = load([row]);
    try {
      const res = await store.trackExtensionUse(row.id, { projectId: 'proj_b' });
      assert.equal(res.ok, true);
      const w = writes(calls);
      assert.equal(w.length, 1);
      assert.deepEqual(Object.keys(w[0].body).sort(), ['last_used_at', 'usage_count']);
      assert.equal(w[0].body.usage_count, (row.usage_count || 0) + 1);
    } finally { restore(); }
  }
});
