'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * SC-1028 (slice 3 of SC-1022). When the database refused a saved-section
 * write, the store used to write data/builder_saved_sections.json instead
 * (read-only on Vercel, so the write vanishes) and answer success; a passing
 * PGRST002 was also read as "table missing" and remembered for the life of the
 * server. These tests drive the real store against a fake database.
 */

const ROOT = path.join(__dirname, '..', '..');
const lib = (name) => require.resolve(path.join(ROOT, 'lib', name));

let config;      // { configured, handler(req) -> {ok,status,data,error} }
let calls;       // every sbQuery request
let fileWrites;  // every writeJsonAtomic call

function stub(file, exports) {
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

function loadStore() {
  stub(lib('supabase.js'), {
    sbQuery: async (req) => { calls.push(req); return config.handler(req); },
    tableConfig: () => ({ builderSavedSections: 'builder_saved_sections' }),
    isConfigured: () => config.configured,
  });
  stub(lib('projectScope.js'), {
    scopedListQuery: async (_t, q) => q,
    scopedIdQuery: async (_t, q) => q,
    scopedInsertRow: async (_t, row) => row,
    scopedPatchRow: async (_t, row) => row,
  });
  stub(lib('localDataFs.js'), {
    writeJsonAtomic: (...args) => { fileWrites.push(args); return config.fileResult || { ok: true }; },
    ensureJsonFile: () => ({ ok: true }),
  });
  delete require.cache[lib('builderSavedSectionsStore.js')];
  return require(lib('builderSavedSectionsStore.js'));
}

const SECTION = { id: 's1', name: 'Header', modules: [] };
const PGRST002 = { ok: false, status: 503, error: 'PGRST002: Could not query the database for the schema cache. Retrying.' };

function setup(handler, extra = {}) {
  config = { configured: true, handler, ...extra };
  calls = [];
  fileWrites = [];
  return loadStore();
}

test('a PGRST002 on create is a failure and the local file is untouched', async () => {
  const store = setup(() => PGRST002);
  const res = await store.createSavedSection({ name: 'Header', section: SECTION });
  assert.equal(res.ok, false);
  assert.ok(res.status >= 400);
  assert.equal(fileWrites.length, 0);
});

test('a PGRST002 on update and delete is a failure and the local file is untouched', async () => {
  const store = setup(() => PGRST002);
  const upd = await store.updateSavedSection('s1', { name: 'x', section: SECTION });
  const del = await store.deleteSavedSection('s1');
  for (const res of [upd, del]) {
    assert.equal(res.ok, false);
    assert.ok(res.status >= 500, `database trouble must not read as "not found" (got ${res.status})`);
  }
  assert.equal(fileWrites.length, 0);
});

test('a refused write after a healthy probe is a failure, not a file write', async () => {
  const store = setup((req) => (req.method === 'POST'
    ? { ok: false, status: 500, error: 'boom' }
    : { ok: true, status: 200, data: [] }));
  const res = await store.createSavedSection({ name: 'Header', section: SECTION });
  assert.equal(res.ok, false);
  assert.equal(res.status, 500);
  assert.equal(fileWrites.length, 0);
});

test('a PGRST002 on the probe is not remembered: the next request asks again', async () => {
  let healthy = false;
  const store = setup((req) => {
    if (!healthy) return PGRST002;
    return req.method === 'DELETE' ? { ok: true, status: 200, data: [{ id: 's1', name: 'Header', section: SECTION }] } : { ok: true, status: 200, data: [] };
  });
  const first = await store.deleteSavedSection('s1');
  assert.equal(first.ok, false);
  healthy = true;
  const second = await store.deleteSavedSection('s1');
  assert.equal(second.ok, true, 'the failed probe must not have been cached as "no table"');
  assert.equal(fileWrites.length, 0);
});

test('a confirmed missing table answers 503 naming the SQL file, and writes no file', async () => {
  const store = setup(() => ({ ok: false, status: 404, error: 'PGRST205: Could not find the table public.builder_saved_sections in the schema cache' }));
  const res = await store.createSavedSection({ name: 'Header', section: SECTION });
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
  assert.match(res.error, /develop_saved_sections_setup\.sql/);
  assert.equal(fileWrites.length, 0);
});

test('deleting a section that is not there still answers 404', async () => {
  const store = setup((req) => ({ ok: true, status: 200, data: [] }));
  const res = await store.deleteSavedSection('nope');
  assert.equal(res.ok, false);
  assert.equal(res.status, 404);
});

test('with no Supabase configured, a failed local file write is reported', async () => {
  const store = setup(() => ({ ok: true, status: 200, data: [] }), {
    configured: false,
    fileResult: { ok: false, skipped: true, reason: 'read-only' },
  });
  const created = await store.createSavedSection({ name: 'Header', section: SECTION });
  assert.equal(created.ok, false);
  assert.equal(calls.length, 0, 'no database call when none is configured');
});
