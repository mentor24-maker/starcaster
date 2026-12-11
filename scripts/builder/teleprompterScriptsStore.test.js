'use strict';

/**
 * Teleprompter scripts saved to the project (SC-984): the store and the API.
 * The fake database reads its schema from the setup file, so a tenant column
 * deleted from the SQL fails here (landmine 12), and rows are checked AFTER the
 * write rather than trusting the insert's success.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');

const SQL_PATH = path.join(__dirname, '..', '..', 'docs', 'SQL', 'teleprompter_scripts_setup.sql');
const SQL_TEXT = fs.readFileSync(SQL_PATH, 'utf8');

const supabasePath = require.resolve('../../lib/supabase.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/teleprompterScriptsStore.js',
  '../../routes/studioTeleprompterScripts.js',
].map((p) => require.resolve(p));

const SCOPE_A = { projectId: 'proj_a', userId: 'user_1' };
const SCOPE_B = { projectId: 'proj_b', userId: 'user_2' };
const UUID = '11111111-1111-4111-8111-111111111111';

function withDb() {
  const db = createFakeDb(parseSchemaText(SQL_TEXT));
  const real = require.cache[supabasePath];
  require.cache[supabasePath] = {
    id: supabasePath,
    filename: supabasePath,
    loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({ teleprompterScripts: 'teleprompter_scripts' }),
      sbQuery: (req) => (db.refuse && db.refuse(req)) || db.sbQuery(req),
    },
  };
  for (const p of MODULES) delete require.cache[p];
  const [, store, route] = MODULES.map((p) => require(p));
  function restore() {
    if (real) require.cache[supabasePath] = real;
    else delete require.cache[supabasePath];
    for (const p of MODULES) delete require.cache[p];
  }
  return { db, store, route, restore };
}

test('the table carries BOTH tenant columns and RLS, and says what breaks without it', () => {
  const schema = parseSchemaText(SQL_TEXT);
  for (const column of ['project_id', 'owner_user_id', 'title', 'body', 'created_at', 'updated_at']) {
    assert.ok(schema.tables.get('teleprompter_scripts').columns.has(column), column);
  }
  assert.ok(schema.rlsEnabled.has('teleprompter_scripts'), 'RLS must be on');
  assert.match(SQL_TEXT, /^-- FEATURE: teleprompter scripts are kept only in the browser that loaded them$/m);
});

test('a created script is read back with BOTH tenant columns stamped, checked on the stored row', async () => {
  const ctx = withDb();
  try {
    const made = await ctx.store.createScript({ title: 'Test take', body: 'Hello there.\n\nSecond paragraph.' }, SCOPE_A);
    assert.equal(made.ok, true, JSON.stringify(made));
    const rows = ctx.db.data.get('teleprompter_scripts');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].project_id, 'proj_a');
    assert.equal(rows[0].owner_user_id, 'user_1');
    const read = await ctx.store.getScript(made.data.id, SCOPE_A);
    assert.deepEqual([read.data.title, read.data.body], ['Test take', 'Hello there.\n\nSecond paragraph.']);
  } finally { ctx.restore(); }
});

test('a second script does not replace the first: both are listed, newest change first', async () => {
  const ctx = withDb();
  try {
    const a = await ctx.store.createScript({ title: 'One', body: 'first words' }, SCOPE_A);
    const b = await ctx.store.createScript({ title: 'Two', body: 'second words' }, SCOPE_A);
    // The fake has no trigger: stand in for the database's own updated_at touch.
    ctx.db.data.get('teleprompter_scripts').find((r) => r.id === a.data.id).updated_at = '2030-01-01T00:00:00Z';
    const list = await ctx.store.listScripts(50, SCOPE_A);
    assert.deepEqual(list.data.map((s) => s.title), ['One', 'Two']);
    assert.deepEqual(new Set(list.data.map((s) => s.id)), new Set([a.data.id, b.data.id]));
  } finally { ctx.restore(); }
});

test('rename and edit change only what was sent; delete removes it', async () => {
  const ctx = withDb();
  try {
    const made = await ctx.store.createScript({ title: 'Old', body: 'the words' }, SCOPE_A);
    const renamed = await ctx.store.updateScript(made.data.id, { title: 'New' }, SCOPE_A);
    assert.deepEqual([renamed.data.title, renamed.data.body], ['New', 'the words']);
    const edited = await ctx.store.updateScript(made.data.id, { body: 'other words' }, SCOPE_A);
    assert.deepEqual([edited.data.title, edited.data.body], ['New', 'other words']);
    assert.equal((await ctx.store.updateScript(made.data.id, {}, SCOPE_A)).status, 400);
    assert.equal((await ctx.store.deleteScript(made.data.id, SCOPE_A)).ok, true);
    assert.equal(ctx.db.data.get('teleprompter_scripts').length, 0);
    assert.equal((await ctx.store.deleteScript(made.data.id, SCOPE_A)).status, 404);
  } finally { ctx.restore(); }
});

test('what cannot be saved is refused in words and nothing is written', async () => {
  const ctx = withDb();
  try {
    const cases = [
      [{ title: 'x', body: '   ' }, /no words in the script/],
      [{ title: 'x' }, /body must be the script text/],
      [{ title: 'x'.repeat(201), body: 'a' }, /most is 200/],
      [{ title: 5, body: 'a' }, /title must be text/],
    ];
    for (const [input, pattern] of cases) {
      const result = await ctx.store.createScript(input, SCOPE_A);
      assert.equal(result.status, 400);
      assert.match(result.error, pattern);
    }
    assert.equal(ctx.db.data.get('teleprompter_scripts').length, 0);
    // A blank title is a title the list can show.
    assert.equal((await ctx.store.createScript({ title: '  ', body: 'a' }, SCOPE_A)).data.title, 'Untitled script');
  } finally { ctx.restore(); }
});

test("another project's scripts never come back and cannot be read, changed or deleted", async () => {
  const ctx = withDb();
  try {
    const mine = await ctx.store.createScript({ title: 'mine', body: 'a b' }, SCOPE_A);
    const theirs = await ctx.store.createScript({ title: 'theirs', body: 'c d' }, SCOPE_B);
    assert.deepEqual((await ctx.store.listScripts(50, SCOPE_A)).data.map((s) => s.id), [mine.data.id]);
    assert.equal((await ctx.store.getScript(theirs.data.id, SCOPE_A)).status, 404);
    assert.equal((await ctx.store.updateScript(theirs.data.id, { title: 'taken' }, SCOPE_A)).status, 404);
    assert.equal((await ctx.store.deleteScript(theirs.data.id, SCOPE_A)).status, 404);
    assert.equal(ctx.db.data.get('teleprompter_scripts').find((r) => r.id === theirs.data.id).title, 'theirs');
    // No project at all must not read everybody's, and a scope passed as the limit is refused.
    assert.equal((await ctx.store.listScripts(50, {})).status, 400);
    assert.equal((await ctx.store.listScripts(SCOPE_A)).status, 400);
    // The shared tenant probe failing must not drop the filter either.
    ctx.db.refuse = (req) => (String(req.query).startsWith('select=project_id,owner_user_id')
      ? Promise.resolve({ ok: false, status: 502, error: 'cold start' }) : null);
    assert.equal((await ctx.store.listScripts(50, SCOPE_A)).data.length, 1);
  } finally { ctx.restore(); }
});

test('table absent: every call says the SQL has not been run, as not-set-up', async () => {
  const ctx = withDb();
  try {
    ctx.db.refuse = () => Promise.resolve({
      ok: false, status: 404, error: "Could not find the table 'public.teleprompter_scripts' in the schema cache",
    });
    const results = [
      await ctx.store.listScripts(50, SCOPE_A),
      await ctx.store.getScript(UUID, SCOPE_A),
      await ctx.store.createScript({ title: 'x', body: 'a' }, SCOPE_A),
      await ctx.store.updateScript(UUID, { title: 'x' }, SCOPE_A),
      await ctx.store.deleteScript(UUID, SCOPE_A),
    ];
    for (const r of results) {
      assert.deepEqual([r.ok, r.status, r.notSetUp], [false, 503, true]);
      assert.match(r.error, /teleprompter_scripts_setup\.sql has not been run/);
    }
  } finally { ctx.restore(); }
});

test('a save the database REFUSED is a failure, never not-set-up and never success', async () => {
  const ctx = withDb();
  try {
    const made = await ctx.store.createScript({ title: 'kept', body: 'a b' }, SCOPE_A);
    ctx.db.refuse = (req) => (req.method !== 'GET'
      ? Promise.resolve({ ok: false, status: 500, error: 'permission denied for table teleprompter_scripts' }) : null);
    for (const r of [
      await ctx.store.createScript({ title: 'x', body: 'a' }, SCOPE_A),
      await ctx.store.updateScript(made.data.id, { body: 'changed' }, SCOPE_A),
      await ctx.store.deleteScript(made.data.id, SCOPE_A),
    ]) {
      assert.equal(r.ok, false);
      assert.equal(r.status, 500);
      assert.notEqual(r.notSetUp, true);
    }
    const rows = ctx.db.data.get('teleprompter_scripts');
    assert.deepEqual(rows.map((r) => r.body), ['a b']);
  } finally { ctx.restore(); }
});

test('the API: create, list, read, change, delete, and the envelope for each refusal', async () => {
  const ctx = withDb();
  try {
    const call = async (method, url, body, scope = SCOPE_A) => {
      const req = {
        method, url, body, headers: {},
        projectContext: { project: { id: scope.projectId } }, authUser: { id: scope.userId },
      };
      const res = {
        statusCode: 0, headers: {}, body: '',
        setHeader() {},
        writeHead(status) { this.statusCode = status; },
        end(chunk) { this.body = chunk; },
      };
      const handled = await ctx.route.handleTeleprompterScripts(req, res, url, method);
      return { handled, status: res.statusCode, json: handled ? JSON.parse(String(res.body)) : null };
    };
    const base = '/api/studio/teleprompter-scripts';
    const made = await call('POST', base, { title: 'First', body: 'one two three' });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.deepEqual((await call('GET', base)).json.data.scripts.map((s) => s.title), ['First']);
    const url = `${base}/${made.json.data.id}`;
    assert.equal((await call('GET', url)).json.data.body, 'one two three');
    assert.equal((await call('POST', url, { title: 'Second' })).json.data.title, 'Second');
    const bad = await call('POST', base, { title: 'x', body: '' });
    assert.deepEqual([bad.status, bad.json.error.code], [400, 'VALIDATION_ERROR']);
    assert.equal((await call('GET', url, undefined, SCOPE_B)).status, 404);
    assert.equal((await call('DELETE', url, undefined, SCOPE_B)).status, 404);
    assert.equal((await call('PUT', url)).status, 405);
    assert.equal((await call('DELETE', url)).status, 200);
    assert.equal((await call('GET', url)).json.error.code, 'NOT_FOUND');
    assert.equal((await call('GET', '/api/studio/footage')).handled, false);

    ctx.db.refuse = () => Promise.resolve({ ok: false, status: 404, error: "relation \"public.teleprompter_scripts\" does not exist" });
    const absent = await call('GET', base);
    assert.deepEqual([absent.status, absent.json.error.code], [503, 'NOT_SET_UP']);
  } finally { ctx.restore(); }
});
