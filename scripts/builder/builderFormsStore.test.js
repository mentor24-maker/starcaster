'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

/**
 * SC-1036. The Forms store used to answer success while nothing was stored:
 * any database error mentioning "relation" (a missing COLUMN says that too)
 * sent it to a local JSON file, which cannot be written on Vercel, and the
 * result of that write was ignored. Failed edits/deletes became "Form not
 * found" and a failed list became an empty list.
 *
 * The database layer is replaced with a stub so every refusal can be forced.
 */

const root = path.join(__dirname, '..', '..');
const supabasePath = require.resolve(path.join(root, 'lib', 'supabase.js'));
const storePath = require.resolve(path.join(root, 'lib', 'builderFormsStore.js'));
const scopePath = require.resolve(path.join(root, 'lib', 'projectScope.js'));
const fsPath = require.resolve(path.join(root, 'lib', 'localDataFs.js'));

function load({ configured = true, respond, writeResult } = {}) {
  const calls = [];
  const real = require(supabasePath);
  const realFs = require(fsPath);
  const realScope = require(scopePath);
  delete require.cache[storePath];
  require.cache[supabasePath].exports = {
    ...real,
    isConfigured: () => configured,
    tableConfig: () => ({ builderForms: 'builder_forms' }),
    sbQuery: async (args) => {
      calls.push(args);
      return respond(args);
    },
  };
  require.cache[scopePath].exports = {
    scopedListQuery: async (_t, q) => q,
    scopedIdQuery: async (_t, q) => q,
    scopedInsertRow: async (_t, row) => row,
    scopedPatchRow: async (_t, row) => row,
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forms-store-'));
  require.cache[fsPath].exports = {
    ...realFs,
    ensureJsonFile: () => ({ ok: true }),
    writeJsonAtomic: (...a) => (writeResult ? writeResult(...a) : { ok: true }),
  };
  const store = require(storePath);
  return { store, calls, restore() {
    require.cache[supabasePath].exports = real;
    require.cache[fsPath].exports = realFs;
    require.cache[scopePath].exports = realScope;
    delete require.cache[storePath];
    fs.rmSync(tmp, { recursive: true, force: true });
  } };
}

require(supabasePath);
require(scopePath);
require(fsPath);

const FORM = { name: 'Lead', formType: 'lead', heading: 'Hi', submitLabel: 'Go', fields: [] };
const MISSING_COLUMN = {
  ok: false, status: 400,
  error: 'column "accent_color" of relation "builder_forms" does not exist',
  raw: { code: '42703', message: 'column "accent_color" of relation "builder_forms" does not exist' },
};

// Probe (select=id&limit=1) succeeds; everything else is `other(args)`.
function probeOk(other) {
  return (args) => (args.query === 'select=id&limit=1' ? { ok: true, status: 200, data: [] } : other(args));
}

test('create: a missing COLUMN is a failure, not a trip to the local file (AC1)', async () => {
  const h = load({ respond: probeOk(() => MISSING_COLUMN) });
  try {
    const res = await h.store.createForm(FORM, { projectId: 'p1' });
    assert.equal(res.ok, false);
    assert.ok(res.status >= 400);
    assert.match(res.error, /accent_color/);
  } finally { h.restore(); }
});

test('update and delete: a database refusal is a failure with its reason (AC1)', async () => {
  const row = { id: 'f1', project_id: 'p1', name: 'x' };
  const h = load({ respond: probeOk((a) => (a.method === 'PATCH' || a.method === 'DELETE'
    ? { ok: false, status: 500, error: 'permission denied for table builder_forms', raw: { code: '42501' } }
    : { ok: true, status: 200, data: [row] })) });
  try {
    const u = await h.store.updateForm('f1', FORM, { projectId: 'p1' });
    assert.equal(u.ok, false);
    assert.notEqual(u.status, 404);
    assert.match(u.error, /permission denied/);
    const d = await h.store.deleteForm('f1', { projectId: 'p1' });
    assert.equal(d.ok, false);
    assert.notEqual(d.status, 404);
    assert.match(d.error, /permission denied/);
  } finally { h.restore(); }
});

test('read-only filesystem: the fallback fails instead of returning the input (AC2)', async () => {
  const h = load({
    configured: false,
    respond: () => { throw new Error('no db'); },
    writeResult: () => ({ ok: false, skipped: true, reason: 'read-only' }),
  });
  try {
    const res = await h.store.createForm(FORM, { projectId: 'p1' });
    assert.equal(res.ok, false);
    assert.match(res.error, /read-only/);
  } finally { h.restore(); }
});

test('a form that does not exist is 404; a database failure on the same call is not (AC3)', async () => {
  const empty = load({ respond: probeOk(() => ({ ok: true, status: 200, data: [] })) });
  try {
    const u = await empty.store.updateForm('nope', FORM, { projectId: 'p1' });
    assert.equal(u.status, 404);
    const d = await empty.store.deleteForm('nope', { projectId: 'p1' });
    assert.equal(d.status, 404);
  } finally { empty.restore(); }

  const broken = load({ respond: probeOk(() => ({ ok: false, status: 502, error: 'Could not reach Supabase: x' })) });
  try {
    const u = await broken.store.updateForm('f1', FORM, { projectId: 'p1' });
    assert.equal(u.ok, false);
    assert.equal(u.status, 502);
    const d = await broken.store.deleteForm('f1', { projectId: 'p1' });
    assert.equal(d.ok, false);
    assert.equal(d.status, 502);
  } finally { broken.restore(); }
});

test('list: a failing read is an error, not an empty list (AC4)', async () => {
  const h = load({ respond: probeOk(() => ({ ok: false, status: 500, error: 'boom', raw: { code: 'XX000' } })) });
  try {
    const res = await h.store.listForms({ projectId: 'p1' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 500);
    assert.match(res.error, /boom/);
  } finally { h.restore(); }
});

test('the local file is still used when the table is genuinely absent or no database is set (AC5)', async () => {
  const absent = load({ respond: () => ({ ok: false, status: 404, error: "Could not find the table 'public.builder_forms' in the schema cache", raw: { code: 'PGRST205' } }) });
  try {
    const res = await absent.store.createForm(FORM, { projectId: 'p1' });
    assert.equal(res.ok, true);
    assert.equal(res.data.name, 'Lead');
  } finally { absent.restore(); }

  const none = load({ configured: false, respond: () => { throw new Error('no db'); } });
  try {
    const res = await none.store.createForm(FORM, { projectId: 'p1' });
    assert.equal(res.ok, true);
    const list = await none.store.listForms({ projectId: 'p1' });
    assert.equal(list.ok, true);
    assert.ok(Array.isArray(list.data));
  } finally { none.restore(); }
});

test('update: a PATCH that matches no row is "not found", never a saved null (round 3)', async () => {
  const row = { id: 'f1', project_id: 'p1', name: 'x' };
  const h = load({ respond: probeOk((a) => (a.method === 'PATCH'
    ? { ok: true, status: 200, data: [] }
    : { ok: true, status: 200, data: [row] })) });
  try {
    const u = await h.store.updateForm('f1', FORM, { projectId: 'p1' });
    assert.equal(u.ok, false);
    assert.equal(u.status, 404);
  } finally { h.restore(); }
});

test('create: an insert that returns no row is a failure, never a created null (round 3)', async () => {
  const h = load({ respond: probeOk(() => ({ ok: true, status: 201, data: [] })) });
  try {
    const res = await h.store.createForm(FORM, { projectId: 'p1' });
    assert.equal(res.ok, false);
    assert.ok(res.status >= 500);
  } finally { h.restore(); }
});

test('a database 4xx keeps its own status instead of becoming 500 (round 3)', async () => {
  const h = load({ respond: probeOk(() => ({ ok: false, status: 409, error: 'duplicate key', raw: { code: '23505' } })) });
  try {
    const res = await h.store.createForm(FORM, { projectId: 'p1' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
  } finally { h.restore(); }
});
