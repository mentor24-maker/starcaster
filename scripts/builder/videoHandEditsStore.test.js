'use strict';

/**
 * Hand-made video edits (SC-966): the rules (lib/handEditList.js), the store
 * and the API. The fake database reads its schema from the setup files, so a
 * tenant column deleted from the SQL fails here (landmine 12), and it runs the
 * history trigger.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
const { checkHandEdit, checkShape } = require('../../lib/handEditList.js');

const SQL_DIR = path.join(__dirname, '..', '..', 'docs', 'SQL');
const SQL_TEXT = ['video_studio_setup.sql', 'video_hand_edits_setup.sql']
  .map((file) => fs.readFileSync(path.join(SQL_DIR, file), 'utf8'))
  .join('\n');

const supabasePath = require.resolve('../../lib/supabase.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/videoSessionsStore.js',
  '../../lib/videoSourcesStore.js',
  '../../lib/videoHandEditsStore.js',
  '../../routes/studioHandEdits.js',
].map((p) => require.resolve(p));

const SCOPE_A = { projectId: 'proj_a', userId: 'user_1' };
const SCOPE_B = { projectId: 'proj_b', userId: 'user_2' };

function withDb() {
  const db = createFakeDb(parseSchemaText(SQL_TEXT));
  const writes = [];
  const real = require.cache[supabasePath];
  require.cache[supabasePath] = {
    id: supabasePath,
    filename: supabasePath,
    loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({
        videoSessions: 'video_sessions', videoSources: 'video_sources', videoHandEdits: 'video_hand_edits',
      }),
      sbQuery: (req) => {
        if (req.table === 'video_hand_edits' && req.method !== 'GET') writes.push(req);
        return (db.refuse && db.refuse(req)) || db.sbQuery(req);
      },
    },
  };
  for (const p of MODULES) delete require.cache[p];
  const [, sessions, sources, store, route] = MODULES.map((p) => require(p));
  function restore() {
    if (real) require.cache[supabasePath] = real;
    else delete require.cache[supabasePath];
    for (const p of MODULES) delete require.cache[p];
  }
  return { db, writes, sessions, sources, store, route, restore };
}

async function seedSource(ctx, durationS, scope = SCOPE_A) {
  const session = await ctx.sessions.createSession({ title: 'A talk' }, scope);
  assert.equal(session.ok, true, JSON.stringify(session));
  const input = { sessionId: session.data.id };
  if (durationS) input.durationS = durationS;
  const source = await ctx.sources.createSource(input, scope);
  assert.equal(source.ok, true, JSON.stringify(source));
  return source.data.id;
}

const clip = (sourceId, inS, outS, extra = {}) => ({ type: 'clip', source_id: sourceId, in_s: inS, out_s: outS, ...extra });

function sample(one, two) {
  return {
    name: 'Intro to the courts',
    items: [
      { type: 'title_card', text: 'Delray Beach', seconds: 3 },
      clip(two, 12.5, 40, { overlays: [{ text: 'Court one', start_s: 1, end_s: 5.5, position: 'bottom' }] }),
      clip(one, 0, 149.2),
    ],
  };
}

test('both tables carry BOTH tenant columns and RLS', () => {
  const schema = parseSchemaText(SQL_TEXT);
  for (const name of ['video_hand_edits', 'video_hand_edit_versions']) {
    for (const column of ['project_id', 'owner_user_id']) {
      assert.ok(schema.tables.get(name).columns.has(column), `${name}.${column}`);
    }
    assert.ok(schema.rlsEnabled.has(name), `${name} must have RLS on`);
  }
  const text = fs.readFileSync(path.join(SQL_DIR, 'video_hand_edits_setup.sql'), 'utf8');
  assert.match(text, /^-- FEATURE: The video editor cannot save/m);
  assert.match(text, /^-- RUN AFTER docs\/SQL\/video_studio_setup\.sql$/m);
});

test('two clips from two recordings, a title card and an overlay read back exactly, in order, tenant stamped', async () => {
  const ctx = withDb();
  try {
    const one = await seedSource(ctx, 149.2);
    const two = await seedSource(ctx, 600);
    const input = sample(one, two);
    const made = await ctx.store.createHandEdit(input, SCOPE_A);
    assert.equal(made.ok, true, JSON.stringify(made));
    const read = await ctx.store.getHandEdit(made.data.id, SCOPE_A);
    assert.deepEqual(read.data.items, sample(one, two).items);
    assert.equal(read.data.name, input.name);
    assert.equal(read.data.formatVersion, 2);
    const rows = ctx.db.data.get('video_hand_edits');
    assert.equal(rows[0].project_id, 'proj_a');
    assert.equal(rows[0].owner_user_id, 'user_1');

    const saved = await ctx.store.saveHandEdit(made.data.id, { name: 'Shorter', items: [clip(one, 1, 2)] }, SCOPE_A);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.deepEqual(saved.data.items, [clip(one, 1, 2)]);
    assert.equal(ctx.db.data.get('video_hand_edits').length, 1);

    // Both saves are kept, each with when it was saved and its tenant.
    const history = ctx.db.data.get('video_hand_edit_versions');
    assert.deepEqual(history.map((v) => v.name), [input.name, 'Shorter']);
    assert.deepEqual(history[0].items, sample(one, two).items);
    for (const version of history) {
      assert.deepEqual([version.edit_id, version.project_id, version.owner_user_id], [made.data.id, 'proj_a', 'user_1']);
      assert.ok(Date.parse(version.saved_at));
    }
  } finally { ctx.restore(); }
});

test('a bad clip is refused naming the clip and the reason, and nothing is written', async () => {
  const ctx = withDb();
  try {
    const one = await seedSource(ctx, 100);
    const theirs = await seedSource(ctx, 100, SCOPE_B);
    const unmeasured = await seedSource(ctx, null);
    const made = await ctx.store.createHandEdit({ name: 'ok', items: [clip(one, 0, 10)] }, SCOPE_A);
    const cases = [
      [clip(one, 0, 101), /^Item 2 \(clip\): its out point \(101 s\) is past the end of the recording \(100 s\)$/],
      [clip(one, 20, 10), /^Item 2 \(clip\): its in point \(20 s\) must be before its out point \(10 s\)$/],
      [clip(theirs, 0, 10), /^Item 2 \(clip\): its recording does not exist in this project$/],
      [clip('not-an-id', 0, 10), /^Item 2 \(clip\): its recording does not exist in this project$/],
      [clip(unmeasured, 0, 10), /^Item 2 \(clip\): the length of its recording is not known yet/],
    ];
    ctx.writes.length = 0;
    for (const [bad, wording] of cases) {
      const input = { name: 'x', items: [clip(one, 0, 10), bad] };
      for (const result of [
        await ctx.store.createHandEdit(input, SCOPE_A),
        await ctx.store.saveHandEdit(made.data.id, input, SCOPE_A),
      ]) {
        assert.equal(result.status, 400);
        assert.match(result.error, wording);
      }
    }
    assert.equal(ctx.writes.length, 0);
  } finally { ctx.restore(); }
});

test('a recording that could not be READ is not reported as missing', async () => {
  const ctx = withDb();
  try {
    const one = await seedSource(ctx, 100);
    ctx.db.refuse = (req) => (req.table === 'video_sources'
      ? Promise.resolve({ ok: false, status: 503, error: 'database stalled' }) : null);
    const result = await ctx.store.createHandEdit({ name: 'x', items: [clip(one, 0, 10)] }, SCOPE_A);
    assert.deepEqual([result.status, result.error], [503, 'database stalled']);
  } finally { ctx.restore(); }
});

test('the rules: shape, overlays and the shared check the Mini will call', () => {
  const recordings = new Map([['r', { projectId: 'proj_a', durationS: 100 }]]);
  const check = (edit) => checkHandEdit(edit, { projectId: 'proj_a', recordings });
  assert.equal(check({ name: 'x', items: [clip('r', 0, 100)] }).ok, true);
  assert.match(check({ name: 'x', items: [] }).error, /at least one/);
  assert.match(check({ name: ' ', items: [clip('r', 0, 1)] }).error, /name needs some text/);
  assert.match(check({ name: 'x', items: [clip('r', 0, 1)], music: 'a' }).error, /does not know: music/);
  assert.match(check({ name: 'x', formatVersion: 3, items: [clip('r', 0, 1)] }).error, /formatVersion 3/);
  assert.equal(check({ name: 'x', formatVersion: 1, items: [clip('r', 0, 1)] }).ok, true, 'an older edit stays valid');
  const crop = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  assert.equal(check({ name: 'x', items: [clip('r', 0, 1, { crop })] }).ok, true, 'a crop on a clip is kept');
  assert.match(check({ name: 'x', items: [clip('r', 0, 1, { crop: { ...crop, x: 0.6 } })] }).error, /^Item 1 \(clip\), crop: reaches past the edge of the picture$/);
  assert.match(check({ name: 'x', items: [clip('r', 0, 1, { crop: { ...crop, w: 0 } })] }).error, /crop: needs a width and a height above 0/);
  assert.match(check({ name: 'x', items: [clip('r', 0, 1, { crop: { ...crop, x: -0.1 } })] }).error, /crop: starts outside the picture/);
  assert.match(check({ name: 'x', items: [clip('r', 0, 1, { crop: { ...crop, z: 1 } })] }).error, /crop: has a field this format does not know: z/);
  const withBroll = (c) => clip('r', 0, 10, { broll: [{ source_id: 'r', in_s: 0, start_s: 1, end_s: 2, crop: c }] });
  assert.equal(check({ name: 'x', items: [withBroll(crop)] }).ok, true, 'a crop on a b-roll stretch is kept');
  assert.match(check({ name: 'x', items: [withBroll({ ...crop, h: 2 })] }).error, /b-roll 1: crop reaches past the edge/);
  const overlay = { text: 'hi', start_s: 0, end_s: 11, position: 'top' };
  assert.match(check({ name: 'x', items: [clip('r', 5, 15, { overlays: [overlay] })] }).error,
    /^Item 1 \(clip\), text overlay 1: ends at 11 s, after the clip does \(it plays for 10 s\)$/);
  assert.match(checkShape({ name: 'x', items: [{ type: 'title_card', text: '', seconds: 3 }] }).error, /Item 1 \(title card\)/);
  assert.equal(checkHandEdit({ name: 'x', items: [clip('r', 0, 1)] }, { projectId: 'proj_b', recordings }).ok, false);
});

test("another project's edits never come back, and cannot be read or saved", async () => {
  const ctx = withDb();
  try {
    const one = await seedSource(ctx, 100);
    const theirs = await seedSource(ctx, 100, SCOPE_B);
    const mine = await ctx.store.createHandEdit({ name: 'mine', items: [clip(one, 0, 1)] }, SCOPE_A);
    const other = await ctx.store.createHandEdit({ name: 'theirs', items: [clip(theirs, 0, 1)] }, SCOPE_B);
    assert.deepEqual((await ctx.store.listHandEdits(50, SCOPE_A)).data.map((e) => e.id), [mine.data.id]);
    assert.equal((await ctx.store.getHandEdit(other.data.id, SCOPE_A)).status, 404);
    const saved = await ctx.store.saveHandEdit(other.data.id, { name: 'taken', items: [clip(one, 0, 1)] }, SCOPE_A);
    assert.equal(saved.status, 404);
    assert.equal(ctx.db.data.get('video_hand_edits').find((r) => r.id === other.data.id).name, 'theirs');
    // No project at all must not read everybody's.
    assert.equal((await ctx.store.listHandEdits(50, {})).status, 400);
    // The shared tenant probe failing must not drop the filter either.
    ctx.db.refuse = (req) => (String(req.query).startsWith('select=project_id,owner_user_id')
      ? Promise.resolve({ ok: false, status: 502, error: 'cold start' }) : null);
    assert.equal((await ctx.store.listHandEdits(50, SCOPE_A)).data.length, 1);
  } finally { ctx.restore(); }
});

test('the API: create, list, read, save, and a refusal in the usual envelope', async () => {
  const ctx = withDb();
  try {
    const one = await seedSource(ctx, 100);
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
      const handled = await ctx.route.handleHandEdits(req, res, url, method);
      return { handled, status: res.statusCode, json: handled ? JSON.parse(String(res.body)) : null };
    };
    const base = '/api/studio/hand-edits';
    const made = await call('POST', base, { name: 'First', items: [clip(one, 0, 10)] });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const list = await call('GET', base);
    assert.deepEqual(list.json.data.edits.map((e) => e.name), ['First']);
    const url = `${base}/${made.json.data.id}`;
    assert.equal((await call('GET', url)).json.data.name, 'First');
    assert.equal((await call('POST', url, { name: 'Second', items: [clip(one, 1, 2)] })).json.data.name, 'Second');
    const bad = await call('POST', url, { name: 'Second', items: [clip(one, 0, 500)] });
    assert.deepEqual([bad.status, bad.json.error.code], [400, 'VALIDATION_ERROR']);
    assert.equal((await call('GET', url, undefined, SCOPE_B)).status, 404);
    assert.equal((await call('DELETE', url)).status, 405);
    assert.equal((await call('GET', '/api/studio/footage')).handled, false);
  } finally { ctx.restore(); }
});
