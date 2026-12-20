'use strict';

/**
 * Page archives belong to the project they were taken in (SC-1030).
 *
 * The Supabase layer is replaced by an in-memory table that applies the
 * filters the store sends. `ownerColumn` models whether
 * builder_page_snapshots has owner_user_id: without it lib/projectScope.js's
 * probe fails and nothing filters (the state before the SQL ran).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.STRICT_PROJECT_SCOPE = '1';

const TABLE = 'builder_page_snapshots';
let rows;
let nextId;
let ownerColumn = true;

function reset() {
  rows = [
    { id: 1, project_id: 'proj_a', owner_user_id: 'u1', label: 'A archive', page_count: 1, pages: [{ id: 'p1' }], created_at: '2026-12-01' },
    { id: 2, project_id: 'proj_b', owner_user_id: 'u2', label: 'B archive', page_count: 1, pages: [{ id: 'p2' }], created_at: '2026-12-02' },
  ];
  nextId = 3;
}

function matches(row, query) {
  const params = new URLSearchParams(query);
  const idEq = params.get('id');
  if (idEq && idEq.startsWith('eq.') && String(row.id) !== idEq.slice(3)) return false;
  const or = params.get('or');
  if (or) {
    const m = /project_id\.eq\.([^,)]+)/.exec(or);
    if (m && row.project_id !== decodeURIComponent(m[1])) return false;
  }
  return true;
}

async function fakeSbQuery({ method = 'GET', query = '', body }) {
  if (query.includes('select=project_id,owner_user_id')) {
    return ownerColumn
      ? { ok: true, status: 200, data: [] }
      : { ok: false, status: 400, error: 'column builder_page_snapshots.owner_user_id does not exist' };
  }
  if (method === 'POST') {
    const created = body.map((r) => {
      const row = { id: nextId++, created_at: '2026-12-19', project_id: '', owner_user_id: '', ...r };
      // Keep `pages` exactly as the store sent it. Production stores the JSON.stringify'd
      // text as ONE jsonb string; parsing it here hid that from the SQL backfill (SC-1030 review).
      rows.push(row);
      return row;
    });
    return { ok: true, status: 201, data: created };
  }
  const hit = rows.filter((r) => matches(r, query));
  if (method === 'DELETE') {
    hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
    return { ok: true, status: 200, data: hit };
  }
  return { ok: true, status: 200, data: hit };
}

function loadStore() {
  const root = path.join(__dirname, '../..');
  const supabaseFile = require.resolve(path.join(root, 'lib/supabase.js'));
  require.cache[supabaseFile] = {
    id: supabaseFile, filename: supabaseFile, loaded: true,
    exports: { sbQuery: fakeSbQuery, tableConfig: () => ({ builderPageSnapshots: TABLE }) },
  };
  delete require.cache[require.resolve(path.join(root, 'lib/projectScope.js'))];
  delete require.cache[require.resolve(path.join(root, 'lib/builderPageSnapshotsStore.js'))];
  return require(path.join(root, 'lib/builderPageSnapshotsStore.js'));
}

const scopeA = { projectId: 'proj_a', userId: 'u1' };

test('list for project A holds only A archives', async () => {
  reset(); ownerColumn = true;
  const store = loadStore();
  const res = await store.listPageSnapshots(scopeA);
  assert.deepEqual(res.data.map((s) => s.id), ['1']);
});

test("get of B's archive while scoped to A answers 404", async () => {
  reset(); ownerColumn = true;
  const store = loadStore();
  const res = await store.getPageSnapshot(2, scopeA);
  assert.equal(res.ok, false);
  assert.equal(res.status, 404);
  assert.equal((await store.getPageSnapshot(1, scopeA)).ok, true);
});

test("existence check of B's archive while scoped to A answers 404", async () => {
  reset(); ownerColumn = true;
  const store = loadStore();
  const res = await store.pageSnapshotExists(2, scopeA);
  assert.equal(res.ok, false);
  assert.equal(res.status, 404);
  assert.equal((await store.pageSnapshotExists(1, scopeA)).ok, true);
});

test("delete of B's archive while scoped to A answers 404 and leaves it there", async () => {
  reset(); ownerColumn = true;
  const store = loadStore();
  const res = await store.deletePageSnapshot(2, scopeA);
  assert.equal(res.ok, false);
  assert.equal(res.status, 404);
  assert.ok(rows.find((r) => r.id === 2), "B's archive must still exist");
  assert.equal((await store.deletePageSnapshot(1, scopeA)).ok, true);
});

test('an archive taken in A is stamped with A project id', async () => {
  reset(); ownerColumn = true;
  const store = loadStore();
  const res = await store.createPageSnapshot({ label: 'new', pages: [{ id: 'p9' }] }, scopeA);
  assert.equal(res.ok, true);
  const saved = rows.find((r) => String(r.id) === res.data.id);
  assert.equal(saved.project_id, 'proj_a');
  assert.equal(saved.owner_user_id, 'u1');
  assert.equal(typeof saved.pages, 'string', 'the store sends pages as a JSON string; the fixture must keep it that way');
});

test('before the SQL runs (no owner_user_id column) the leak is visible: this test pins the broken state', async () => {
  reset(); ownerColumn = false;
  const store = loadStore();
  const list = await store.listPageSnapshots(scopeA);
  assert.equal(list.data.length, 2, 'unscoped: A sees B');
  ownerColumn = true;
});
