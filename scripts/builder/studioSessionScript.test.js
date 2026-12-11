'use strict';

/**
 * A recording session tied to the saved teleprompter script it was read from
 * (SC-985, slice 2 of 2 from SC-984): the store's checks and the API route.
 * The fake database reads its schema from the three SQL files, so the new
 * column, its foreign key and `on delete set null` come from the SQL itself.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');

const SQL_DIR = path.join(__dirname, '..', '..', 'docs', 'SQL');
const read = (name) => fs.readFileSync(path.join(SQL_DIR, name), 'utf8');
const LINK_SQL = read('video_session_script_link.sql');
const FULL_SQL = [read('video_studio_setup.sql'), read('teleprompter_scripts_setup.sql'), LINK_SQL].join('\n');

const supabasePath = require.resolve('../../lib/supabase.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/teleprompterScriptsStore.js',
  '../../lib/videoSourcesStore.js',
  '../../lib/videoSessionsStore.js',
  '../../routes/studioSessionScript.js',
].map((p) => require.resolve(p));

const SCOPE_A = { projectId: 'proj_a', userId: 'user_1' };
const SCOPE_B = { projectId: 'proj_b', userId: 'user_2' };

function withDb(sqlText = FULL_SQL) {
  const db = createFakeDb(parseSchemaText(sqlText));
  const real = require.cache[supabasePath];
  require.cache[supabasePath] = {
    id: supabasePath,
    filename: supabasePath,
    loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({
        videoSessions: 'video_sessions',
        videoSources: 'video_sources',
        teleprompterScripts: 'teleprompter_scripts',
      }),
      sbQuery: (req) => (db.refuse && db.refuse(req)) || db.sbQuery(req),
    },
  };
  for (const p of MODULES) delete require.cache[p];
  const [, scripts, , sessions, route] = MODULES.map((p) => require(p));
  function restore() {
    if (real) require.cache[supabasePath] = real;
    else delete require.cache[supabasePath];
    for (const p of MODULES) delete require.cache[p];
  }
  return { db, scripts, sessions, route, restore };
}

async function seed(ctx, scope = SCOPE_A) {
  const session = await ctx.sessions.createSession({ title: 'A talk' }, scope);
  assert.equal(session.ok, true, JSON.stringify(session));
  const script = await ctx.scripts.createScript({ title: 'Test take', body: 'Hello there.' }, scope);
  assert.equal(script.ok, true, JSON.stringify(script));
  return { session: session.data, script: script.data };
}

const storedSession = (ctx, id) => ctx.db.data.get('video_sessions').find((r) => r.id === id);

test('the SQL says what breaks without it, runs after the scripts table, and links by id', () => {
  assert.match(LINK_SQL, /^-- FEATURE: a recording cannot be tied to the script it was read from$/m);
  assert.match(LINK_SQL, /^-- RUN AFTER docs\/SQL\/teleprompter_scripts_setup\.sql$/m);
  assert.match(LINK_SQL, /script_id uuid/);
  assert.match(LINK_SQL, /on delete set null/);
  const schema = parseSchemaText(FULL_SQL);
  assert.ok(schema.tables.get('video_sessions').columns.has('script_id'));
});

test('a session can be given a script, changed to another, and cleared; the stored row agrees', async () => {
  const ctx = withDb();
  try {
    const { session, script } = await seed(ctx);
    assert.equal(session.scriptId, '', 'a new session has no script');
    const other = await ctx.scripts.createScript({ title: 'Second', body: 'More words.' }, SCOPE_A);

    const tied = await ctx.sessions.updateSession(session.id, { scriptId: script.id }, SCOPE_A);
    assert.equal(tied.ok, true, JSON.stringify(tied));
    assert.equal(tied.data.scriptId, script.id);
    assert.equal(storedSession(ctx, session.id).script_id, script.id);

    const changed = await ctx.sessions.updateSession(session.id, { scriptId: other.data.id }, SCOPE_A);
    assert.equal(changed.data.scriptId, other.data.id);
    assert.equal(storedSession(ctx, session.id).script_id, other.data.id);

    const cleared = await ctx.sessions.updateSession(session.id, { scriptId: null }, SCOPE_A);
    assert.equal(cleared.ok, true);
    assert.equal(cleared.data.scriptId, '');
    assert.equal(storedSession(ctx, session.id).script_id, null);
  } finally { ctx.restore(); }
});

test("the store refuses another project's script and writes nothing", async () => {
  const ctx = withDb();
  try {
    const { session } = await seed(ctx);
    const theirs = await ctx.scripts.createScript({ title: 'theirs', body: 'secret words' }, SCOPE_B);
    const refused = await ctx.sessions.updateSession(session.id, { scriptId: theirs.data.id }, SCOPE_A);
    assert.equal(refused.ok, false);
    assert.equal(refused.status, 404);
    assert.match(refused.error, /does not exist in this project/);
    assert.equal(storedSession(ctx, session.id).script_id, null);
    // Not an id at all, and an id of the wrong type, are refused too.
    assert.equal((await ctx.sessions.updateSession(session.id, { scriptId: 'not-an-id' }, SCOPE_A)).status, 404);
    assert.equal((await ctx.sessions.updateSession(session.id, { scriptId: 7 }, SCOPE_A)).status, 400);
    assert.equal(storedSession(ctx, session.id).script_id, null);
  } finally { ctx.restore(); }
});

test("another project's session cannot be tied to my script", async () => {
  const ctx = withDb();
  try {
    const { session } = await seed(ctx, SCOPE_B);
    const mine = await ctx.scripts.createScript({ title: 'mine', body: 'my words' }, SCOPE_A);
    const refused = await ctx.sessions.updateSession(session.id, { scriptId: mine.data.id }, SCOPE_A);
    assert.equal(refused.ok, false);
    assert.equal(storedSession(ctx, session.id).script_id, null);
  } finally { ctx.restore(); }
});

test('renaming the script shows on the session with no further step; deleting it leaves the session and its files alone', async () => {
  const ctx = withDb();
  try {
    const { session, script } = await seed(ctx);
    await ctx.sessions.updateSession(session.id, { scriptId: script.id }, SCOPE_A);
    const { buildFootage } = require('../../lib/studioFootage');
    const view = async () => {
      const sessions = await ctx.sessions.listSessions(50, SCOPE_A);
      const scripts = await ctx.scripts.listScripts(50, SCOPE_A);
      return buildFootage({ sessions: sessions.data, sources: [{ id: 's1', sessionId: session.id, lane: 'iphone' }], scripts: scripts.data })
        .sessions.find((g) => g.id === session.id);
    };
    let group = await view();
    assert.deepEqual([group.scriptId, group.scriptTitle], [script.id, 'Test take']);

    await ctx.scripts.updateScript(script.id, { title: 'Test take 2' }, SCOPE_A);
    group = await view();
    assert.equal(group.scriptTitle, 'Test take 2');

    assert.equal((await ctx.scripts.deleteScript(script.id, SCOPE_A)).ok, true);
    assert.equal(ctx.db.data.get('video_sessions').length, 1, 'the session is still there');
    assert.equal(storedSession(ctx, session.id).script_id, null, 'on delete set null');
    group = await view();
    assert.deepEqual([group.scriptId, group.scriptTitle], ['', '']);
    assert.equal(group.sources.length, 1, 'its files are untouched');
  } finally { ctx.restore(); }
});

test('with the scripts unread the id is kept, not shown as none', () => {
  const { buildFootage } = require('../../lib/studioFootage');
  const view = buildFootage({
    sessions: [{ id: 'x1', title: 'T', state: 'new', scriptId: 'abc' }],
    sources: [{ id: 's1', sessionId: 'x1', lane: 'iphone' }],
    scripts: null,
  });
  assert.equal(view.sessions[0].scriptId, 'abc');
});

test('with the column absent a row reads scriptId null (not set up), and a write says which file to run', async () => {
  const ctx = withDb(`${read('video_studio_setup.sql')}\n${read('teleprompter_scripts_setup.sql')}`);
  try {
    const session = await ctx.sessions.createSession({ title: 'A talk' }, SCOPE_A);
    assert.equal(session.data.scriptId, null);
    const script = await ctx.scripts.createScript({ title: 'x', body: 'words' }, SCOPE_A);
    ctx.db.refuse = (req) => (req.method === 'PATCH' && req.table === 'video_sessions'
      ? Promise.resolve({ ok: false, status: 400, error: "Could not find the 'script_id' column of 'video_sessions' in the schema cache" })
      : null);
    const result = await ctx.sessions.updateSession(session.data.id, { scriptId: script.data.id }, SCOPE_A);
    assert.equal(result.ok, false);
    assert.equal(result.notSetUp, true);
    assert.match(result.error, /video_session_script_link\.sql/);
    // A database that REFUSED for another reason is not softened into "not set up".
    ctx.db.refuse = (req) => (req.method === 'PATCH' && req.table === 'video_sessions'
      ? Promise.resolve({ ok: false, status: 500, error: 'boom' }) : null);
    const refused = await ctx.sessions.updateSession(session.data.id, { scriptId: script.data.id }, SCOPE_A);
    assert.equal(refused.notSetUp, undefined);
    assert.equal(refused.error, 'boom');
  } finally { ctx.restore(); }
});

function fakeRes() {
  const out = { status: 0, body: null };
  return {
    out,
    res: {
      statusCode: 0,
      setHeader() {},
      writeHead(code) { out.status = code; },
      end(text) { out.body = text ? JSON.parse(text) : null; out.status = out.status || this.statusCode; },
    },
  };
}

test('the route ties, clears and refuses, and answers in the usual envelope', async () => {
  const ctx = withDb();
  try {
    const { session, script } = await seed(ctx);
    const call = async (method, body, scope = SCOPE_A, id = session.id) => {
      const { res, out } = fakeRes();
      const req = {
        method,
        projectContext: { project: { id: scope.projectId } },
        authUser: { id: scope.userId },
        headers: {},
        body,
        [Symbol.asyncIterator]: async function* () { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); },
      };
      const handled = await ctx.route.handleSessionScript(req, res, `/api/studio/sessions/${id}/script`, method);
      return { handled, out };
    };
    let r = await call('POST', { scriptId: script.id });
    assert.equal(r.handled, true);
    assert.equal(r.out.status, 200, JSON.stringify(r.out));
    assert.equal(r.out.body.data.scriptId, script.id);
    assert.equal(storedSession(ctx, session.id).script_id, script.id);

    r = await call('POST', { scriptId: null });
    assert.equal(r.out.body.data.scriptId, '');
    assert.equal(storedSession(ctx, session.id).script_id, null);

    r = await call('POST', {});
    assert.equal(r.out.status, 400);
    r = await call('GET');
    assert.equal(r.out.status, 405);
    r = await call('POST', { scriptId: script.id }, SCOPE_A, '%E0%A4%A');
    assert.equal(r.out.status, 400, 'a malformed id is a 400, not a thrown 500');
    r = await call('POST', { scriptId: script.id }, SCOPE_B);
    assert.equal(r.out.status, 404, 'another project cannot reach this session');
    assert.equal(storedSession(ctx, session.id).script_id, null);
  } finally { ctx.restore(); }
});

test('Footage names the file that is actually missing: the scripts table first, then the column', () => {
  const { scriptLinkView } = require('../../routes/studio.js');
  const tableMissing = scriptLinkView([{ scriptId: null }], {
    ok: false, notSetUp: true, error: 'Saved scripts are not set up on this database yet — docs/SQL/teleprompter_scripts_setup.sql has not been run.',
  });
  assert.equal(tableMissing.state, 'not-set-up');
  assert.match(tableMissing.error, /teleprompter_scripts_setup\.sql/);
  assert.doesNotMatch(tableMissing.error, /video_session_script_link/);

  const columnMissing = scriptLinkView([{ scriptId: null }], { ok: true, data: [] });
  assert.equal(columnMissing.state, 'not-set-up');
  assert.match(columnMissing.error, /video_session_script_link\.sql/);
});
