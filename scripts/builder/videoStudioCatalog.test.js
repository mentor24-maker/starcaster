'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/**
 * Studio Phase 1 · 1 of 8 (86bbjv681) — the catalog tables and their stores.
 *
 * The fake database underneath these tests reads its schema FROM
 * docs/SQL/video_studio_setup.sql (scripts/builder/sqlSchemaFake.js), so a
 * column deleted from the SQL fails the test rather than quietly disagreeing
 * with the code. That matters most for the two tenant columns: a table
 * carrying only one makes lib/projectScope.js's probe fail, and scopedInsertRow
 * then stops stamping EITHER — inserts still succeed and the rows land with no
 * tenant at all (CLAUDE.md landmine 12; 550 such rows shipped on 2026-08-16).
 */

const SQL_PATH = path.join(__dirname, '..', '..', 'docs', 'SQL', 'video_studio_setup.sql');
const { parseSchemaFile, parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');

const supabasePath = require.resolve('../../lib/supabase.js');
const projectScopePath = require.resolve('../../lib/projectScope.js');
const sessionsStorePath = require.resolve('../../lib/videoSessionsStore.js');
const sourcesStorePath = require.resolve('../../lib/videoSourcesStore.js');

const SCOPE_A = { projectId: 'proj_a', userId: 'user_1' };
const SCOPE_B = { projectId: 'proj_b', userId: 'user_2' };

/** Swap lib/supabase for the SQL-backed fake and hand back live stores. */
function withDb(wrapQuery = null) {
  const schema = parseSchemaFile(SQL_PATH);
  const db = createFakeDb(schema);
  const fakeSupabase = {
    isConfigured: () => true,
    tableConfig: () => ({ videoSessions: 'video_sessions', videoSources: 'video_sources' }),
    sbQuery: wrapQuery ? wrapQuery(db.sbQuery) : db.sbQuery,
  };

  const realSupabase = require.cache[supabasePath];
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true, exports: fakeSupabase,
  };
  // projectScope destructures sbQuery at load AND caches its column probe per
  // table, so it must be re-required per test or it answers from the last one.
  delete require.cache[projectScopePath];
  delete require.cache[sessionsStorePath];
  delete require.cache[sourcesStorePath];

  const projectScope = require(projectScopePath);
  const sessions = require(sessionsStorePath);
  const sources = require(sourcesStorePath);

  function restore() {
    if (realSupabase) require.cache[supabasePath] = realSupabase;
    else delete require.cache[supabasePath];
    delete require.cache[projectScopePath];
    delete require.cache[sessionsStorePath];
    delete require.cache[sourcesStorePath];
  }

  return { schema, db, projectScope, sessions, sources, restore };
}

/**
 * A uuid-SHAPED literal for a test that needs a fixed id.
 *
 * The fake checks declared types now, so `'fixed-id'` in a uuid column is a
 * 400 before it can reach the constraint the test is actually about. These
 * stay hand-written rather than generated so each test's ids are legible.
 */
function uuid(n) {
  // Same shape createFakeDb generates, letters included — see the note there
  // for why an all-zero uuid makes a casing bug untestable.
  return `a115c635-8658-4dad-a8b1-${String(n).padStart(12, '0')}`;
}

async function seedSession(sessions, scope = SCOPE_A, title = 'A talk') {
  const created = await sessions.createSession({ title }, scope);
  assert.equal(created.ok, true, created.error);
  return created.data;
}

// ── The schema itself ───────────────────────────────────────────────────────

test('both tables carry BOTH tenant columns, and project_id is text', () => {
  const schema = parseSchemaFile(SQL_PATH);
  for (const tableName of ['video_sessions', 'video_sources']) {
    const table = schema.tables.get(tableName);
    assert.ok(table, `${tableName} is missing from the SQL`);
    const projectId = table.columns.get('project_id');
    assert.ok(projectId, `${tableName} has no project_id`);
    assert.ok(
      table.columns.get('owner_user_id'),
      `${tableName} has project_id but no owner_user_id — scopedInsertRow would stamp NEITHER`
    );
    assert.equal(projectId.type, 'text', `${tableName}.project_id must be text, never uuid (DOCTRINE 5.13)`);
    assert.equal(projectId.notNull, true, `${tableName}.project_id must be not null`);
    assert.ok(schema.rlsEnabled.has(tableName), `${tableName} does not enable row level security`);
  }
});

test("lib/projectScope.js's column probe succeeds on both tables", async () => {
  const { projectScope, restore } = withDb();
  try {
    assert.equal(await projectScope.supportsProjectColumns('video_sessions'), true);
    assert.equal(await projectScope.supportsProjectColumns('video_sources'), true);
  } finally {
    restore();
  }
});

test('the probe FAILS on a table missing owner_user_id — the guard above can fail', async () => {
  // Proves the probe test is a real test: same code, one column removed.
  const schema = parseSchemaText(`
    create table if not exists public.video_sessions (
      id uuid primary key default gen_random_uuid(),
      project_id text not null,
      title text not null default ''
    );
    alter table public.video_sessions enable row level security;
  `);
  const db = createFakeDb(schema);
  const realSupabase = require.cache[supabasePath];
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: { isConfigured: () => true, tableConfig: () => ({}), sbQuery: db.sbQuery },
  };
  delete require.cache[projectScopePath];
  try {
    const projectScope = require(projectScopePath);
    assert.equal(await projectScope.supportsProjectColumns('video_sessions'), false);
    const row = await projectScope.scopedInsertRow('video_sessions', { title: 'x' }, SCOPE_A);
    assert.equal(row.project_id, undefined, 'this is the silent failure landmine 12 describes');
  } finally {
    if (realSupabase) require.cache[supabasePath] = realSupabase;
    else delete require.cache[supabasePath];
    delete require.cache[projectScopePath];
  }
});

test('the SQL is idempotent: every statement is guarded, and parsing it twice is identical', () => {
  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  const once = parseSchemaText(sql);
  const twice = parseSchemaText(`${sql}\n${sql}`);

  assert.deepEqual([...twice.tables.keys()], [...once.tables.keys()]);
  assert.deepEqual(twice.indexes.map((i) => i.name), once.indexes.map((i) => i.name));
  for (const [name, table] of once.tables) {
    assert.deepEqual([...twice.tables.get(name).columns.keys()], [...table.columns.keys()]);
  }

  for (const statement of once.statements) {
    const normalized = statement.replace(/\s+/g, ' ').trim().toLowerCase();
    if (normalized.startsWith('create')) {
      assert.ok(
        normalized.includes('if not exists'),
        `not idempotent — "${normalized.slice(0, 70)}" would fail on a second run`
      );
    }
    assert.ok(
      !/^(drop|truncate|delete)\b/.test(normalized),
      `a setup file must not destroy anything: "${normalized.slice(0, 70)}"`
    );
  }
});

// ── Tenanting: the row that actually lands ──────────────────────────────────

test('a session written through scopedInsertRow READS BACK with a project_id', async () => {
  const { db, sessions, restore } = withDb();
  try {
    const created = await sessions.createSession({ title: 'Delray walkthrough' }, SCOPE_A);
    assert.equal(created.ok, true);
    assert.equal(created.status, 201);

    // Do NOT trust the insert's success — read the stored row back.
    const stored = db.data.get('video_sessions')[0];
    assert.equal(stored.project_id, 'proj_a');
    assert.ok(String(stored.project_id).trim().length > 0, 'row landed untenanted');
    assert.equal(stored.owner_user_id, 'user_1');

    const readBack = await sessions.getSessionById(created.data.id, SCOPE_A);
    assert.equal(readBack.ok, true);
    assert.equal(readBack.data.projectId, 'proj_a');
  } finally {
    restore();
  }
});

test('a source written through scopedInsertRow READS BACK with a project_id', async () => {
  const { db, sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource(
      { sessionId: session.id, layerRole: 'subject', contentHash: 'abc123' },
      SCOPE_A
    );
    assert.equal(created.ok, true, created.error);

    const stored = db.data.get('video_sources')[0];
    assert.equal(stored.project_id, 'proj_a');
    assert.equal(stored.owner_user_id, 'user_1');
    assert.equal(stored.layer_role, 'subject');
  } finally {
    restore();
  }
});

test("another project cannot read this project's session", async () => {
  const { sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions, SCOPE_A);
    const stolen = await sessions.getSessionById(session.id, SCOPE_B);
    assert.equal(stolen.ok, false);
    assert.equal(stolen.status, 404);
  } finally {
    restore();
  }
});

// ── finding one session by its title ────────────────────────────────────────

test('a session is found by its exact title, scoped, without a list scan', async () => {
  // Ingest (4/8) files footage into a HOLDING session named for its lane and
  // day, and used to look for that title inside listSessions(200, scope) —
  // which orders by recorded_at desc, so past ~200 sessions a backfilled older
  // day falls off the page and a duplicate holding session is made on every
  // single ingest. A list read is not a lookup.
  const { sessions, restore } = withDb();
  try {
    await seedSession(sessions, SCOPE_A, 'Unsorted — inbox — 2026-09-15');
    const found = await sessions.findSessionByTitle('Unsorted — inbox — 2026-09-15', SCOPE_A);
    assert.equal(found.ok, true);
    assert.equal(found.data.title, 'Unsorted — inbox — 2026-09-15');
  } finally {
    restore();
  }
});

test('the SAME title is past the end of a 200-session page and is still found', async () => {
  // The defect, reproduced: the holding session is the OLDEST recording, so
  // ordering by recorded_at desc puts it past any page of newer ones. 205
  // sessions is enough to push it off a page of 200.
  const { sessions, restore } = withDb();
  try {
    const wanted = 'Unsorted — inbox — 2020-01-01';
    await sessions.createSession({ title: wanted, recordedAt: '2020-01-01T00:00:00.000Z' }, SCOPE_A);
    for (let i = 0; i < 205; i += 1) {
      await sessions.createSession(
        { title: `Newer ${i}`, recordedAt: `2026-09-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z` },
        SCOPE_A
      );
    }

    const page = await sessions.listSessions(200, SCOPE_A);
    assert.equal(page.ok, true);
    assert.equal(
      page.data.some((sess) => sess.title === wanted), false,
      'the holding session really is off the end of the page — this is the trap'
    );

    const found = await sessions.findSessionByTitle(wanted, SCOPE_A);
    assert.equal(found.ok, true);
    assert.equal(found.data.title, wanted, 'but the targeted lookup still finds it');
  } finally {
    restore();
  }
});

test('a title nobody has used is data: null, NOT a 404', async () => {
  // "We have not got this yet" and "the database is unreachable" have to stay
  // on different paths, or the caller retries a question already answered.
  const { sessions, restore } = withDb();
  try {
    const missing = await sessions.findSessionByTitle('Unsorted — inbox — 1999-01-01', SCOPE_A);
    assert.equal(missing.ok, true);
    assert.equal(missing.status, 200);
    assert.equal(missing.data, null);
  } finally {
    restore();
  }
});

test("another project's session with the same title is not found", async () => {
  const { sessions, restore } = withDb();
  try {
    await seedSession(sessions, SCOPE_B, 'Unsorted — inbox — 2026-09-15');
    const found = await sessions.findSessionByTitle('Unsorted — inbox — 2026-09-15', SCOPE_A);
    assert.equal(found.ok, true);
    assert.equal(found.data, null, 'a holding session is per project, like everything else here');
  } finally {
    restore();
  }
});

// ── content_hash dedupe ─────────────────────────────────────────────────────

test('the same content_hash twice in ONE project is rejected', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const first = await sources.createSource(
      { sessionId: session.id, contentHash: 'hash-1', layerRole: 'background' }, SCOPE_A
    );
    assert.equal(first.ok, true, first.error);

    const second = await sources.createSource(
      { sessionId: session.id, contentHash: 'hash-1', layerRole: 'reference' }, SCOPE_A
    );
    assert.equal(second.ok, false);
    assert.equal(second.status, 409);
    assert.match(second.error, /already in the catalog/i);
  } finally {
    restore();
  }
});

test('the same content_hash under a DIFFERENT project is allowed', async () => {
  const { db, sessions, sources, restore } = withDb();
  try {
    const sessionA = await seedSession(sessions, SCOPE_A);
    const sessionB = await seedSession(sessions, SCOPE_B, 'Another shoot');

    const first = await sources.createSource({ sessionId: sessionA.id, contentHash: 'shared' }, SCOPE_A);
    const second = await sources.createSource({ sessionId: sessionB.id, contentHash: 'shared' }, SCOPE_B);

    assert.equal(first.ok, true, first.error);
    assert.equal(second.ok, true, second.error);
    assert.equal(db.data.get('video_sources').length, 2);
  } finally {
    restore();
  }
});

test('rows with no content_hash yet do not collide with each other', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const first = await sources.createSource({ sessionId: session.id }, SCOPE_A);
    const second = await sources.createSource({ sessionId: session.id }, SCOPE_A);
    assert.equal(first.ok, true, first.error);
    assert.equal(second.ok, true, 'the unique index is partial: hashes are null until Studio 4/8 reads the bytes');
  } finally {
    restore();
  }
});

// ── layer_role ──────────────────────────────────────────────────────────────

test('layer_role accepts exactly the four values, in the store and in the table', async () => {
  const { db, sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    for (const role of ['background', 'subject', 'plate', 'reference']) {
      const created = await sources.createSource({ sessionId: session.id, layerRole: role }, SCOPE_A);
      assert.equal(created.ok, true, `${role} should be allowed: ${created.error}`);
      assert.equal(created.data.layerRole, role);
    }

    const rejected = await sources.createSource({ sessionId: session.id, layerRole: 'hero' }, SCOPE_A);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.status, 400);

    // And the table refuses it too, so a future caller that skips the store
    // cannot write a fifth role.
    const direct = await db.sbQuery({
      method: 'POST',
      table: 'video_sources',
      query: 'select=*',
      body: [{ project_id: 'proj_a', session_id: session.id, layer_role: 'hero' }],
    });
    assert.equal(direct.ok, false);
    assert.match(direct.error, /check constraint/i);
  } finally {
    restore();
  }
});

// ── Envelopes and the limit-first signature ─────────────────────────────────

test('every store function returns the { ok, status, data } envelope', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const source = await sources.createSource({ sessionId: session.id }, SCOPE_A);

    const results = [
      await sessions.getSessionById(session.id, SCOPE_A),
      await sessions.listSessions(10, SCOPE_A),
      await sessions.updateSession(session.id, { state: 'ready' }, SCOPE_A),
      await sources.getSourceById(source.data.id, SCOPE_A),
      await sources.listSources(10, SCOPE_A),
      await sources.listSourcesForSession(session.id, SCOPE_A),
      await sources.updateSource(source.data.id, { state: 'probed', width: 1920 }, SCOPE_A),
    ];

    for (const result of results) {
      assert.equal(typeof result.ok, 'boolean', 'a store returned a bare row, not an envelope');
      assert.equal(typeof result.status, 'number');
      assert.ok('data' in result, 'no data key on the envelope');
      assert.equal(result.ok, true, result.error);
    }
    assert.equal(results[1].status, 200);
    assert.ok(Array.isArray(results[1].data));
  } finally {
    restore();
  }
});

test('lists take the LIMIT first — a scope in that position is refused, not coerced', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    await seedSession(sessions, SCOPE_A);
    await seedSession(sessions, SCOPE_B, 'Other project');

    // The bug this guards (DOCTRINE 5.10): listSessions(scope) would read the
    // scope as a limit, apply no project filter, and return both projects.
    const wrong = await sessions.listSessions(SCOPE_A);
    assert.equal(wrong.ok, false);
    assert.equal(wrong.status, 400);
    assert.match(wrong.error, /limit must be a number/i);

    const wrongSources = await sources.listSources(SCOPE_A);
    assert.equal(wrongSources.ok, false);
    assert.equal(wrongSources.status, 400);

    const right = await sessions.listSessions(50, SCOPE_A);
    assert.equal(right.ok, true);
    assert.equal(right.data.length, 1, 'only this project’s sessions');
    assert.equal(right.data[0].projectId, 'proj_a');
  } finally {
    restore();
  }
});

test('a list defaults its limit and caps it', async () => {
  const { db, sessions, restore } = withDb();
  try {
    await sessions.listSessions(undefined, SCOPE_A);
    await sessions.listSessions(99999, SCOPE_A);
    const queries = db.calls.filter((call) => call.method === 'GET').map((call) => call.query);
    assert.ok(queries.some((query) => query.includes('limit=200')), 'default limit');
    assert.ok(queries.some((query) => query.includes('limit=1000')), 'capped limit');
  } finally {
    restore();
  }
});

// ── Updates ─────────────────────────────────────────────────────────────────

test('a session records its programme-audio source and sync confidence', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const source = await sources.createSource({ sessionId: session.id, layerRole: 'subject' }, SCOPE_A);

    const updated = await sessions.updateSession(
      session.id,
      { programAudioSourceId: source.data.id, syncConfidence: 0.92, state: 'synced' },
      SCOPE_A
    );
    assert.equal(updated.ok, true, updated.error);
    assert.equal(updated.data.programAudioSourceId, source.data.id);
    assert.equal(updated.data.syncConfidence, 0.92);
    assert.equal(updated.data.state, 'synced');
  } finally {
    restore();
  }
});

test('sync confidence is clamped to 0..1 so it cannot be stored as a percentage', async () => {
  const { sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const updated = await sessions.updateSession(session.id, { syncConfidence: 92 }, SCOPE_A);
    assert.equal(updated.data.syncConfidence, 1);
  } finally {
    restore();
  }
});

test('an unknown state is refused rather than written', async () => {
  const { db, sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const before = db.calls.length;
    const bad = await sessions.updateSession(session.id, { state: 'rendering' }, SCOPE_A);
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 400);
    assert.equal(db.calls.length, before, 'nothing should have been sent');
  } finally {
    restore();
  }
});

test("another project's update finds nothing and says so", async () => {
  const { sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions, SCOPE_A);
    const stolen = await sessions.updateSession(session.id, { state: 'ready' }, SCOPE_B);
    assert.equal(stolen.ok, false);
    assert.equal(stolen.status, 404);
  } finally {
    restore();
  }
});

test('a session lists only its own sources', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const first = await seedSession(sessions, SCOPE_A, 'First');
    const second = await seedSession(sessions, SCOPE_A, 'Second');
    await sources.createSource({ sessionId: first.id, layerRole: 'background' }, SCOPE_A);
    await sources.createSource({ sessionId: first.id, layerRole: 'subject' }, SCOPE_A);
    await sources.createSource({ sessionId: second.id, layerRole: 'plate' }, SCOPE_A);

    const listed = await sources.listSourcesForSession(first.id, SCOPE_A);
    assert.equal(listed.ok, true);
    assert.equal(listed.data.length, 2);
    assert.deepEqual(listed.data.map((row) => row.layerRole), ['background', 'subject']);
  } finally {
    restore();
  }
});

test('the probe columns land as numbers the pipeline can use', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource({ sessionId: session.id }, SCOPE_A);
    const updated = await sources.updateSource(created.data.id, {
      durationS: '61.5', width: '1920', height: '1080', fps: '29.97',
      codec: 'hevc', deviceLane: 'iphone', state: 'probed',
    }, SCOPE_A);

    assert.equal(updated.ok, true, updated.error);
    assert.equal(updated.data.durationS, 61.5);
    assert.equal(updated.data.width, 1920);
    assert.equal(updated.data.fps, 29.97);
    assert.equal(updated.data.codec, 'hevc');
    assert.equal(updated.data.deviceLane, 'iphone');
  } finally {
    restore();
  }
});

// ── Review fixes on PR #422 ─────────────────────────────────────────────────

/**
 * Five things review found, three of them blockers. The two that matter most
 * are a tenancy hole in the ticket whose whole subject is tenancy, and a test
 * fake that silently ignored ORDER BY — so twenty ordering assertions were
 * asserting nothing at all.
 */

test('a source cannot be attached to ANOTHER project\'s session', async () => {
  // The foreign key is satisfied by any session anywhere, so without an
  // explicit check project A could hang a row off project B's session: the row
  // lands stamped project_id = A while living under B's session, and B
  // deleting that session cascades A's row away. Review reproduced exactly
  // that, end to end.
  const { sessions, sources, restore } = withDb();
  try {
    const bSession = await seedSession(sessions, SCOPE_B, "B's private session");

    const stolen = await sources.createSource({ sessionId: bSession.id, layerRole: 'reference' }, SCOPE_A);
    assert.equal(stolen.ok, false, 'A must not be able to attach to B\'s session');
    assert.equal(stolen.status, 404);
    assert.match(stolen.error, /does not exist in this project/);

    // And B is unaffected — nothing was created anywhere.
    const bList = await sources.listSourcesForSession(bSession.id, SCOPE_B);
    assert.equal(bList.ok, true, bList.error);
    assert.equal(bList.data.length, 0, 'nothing may have been written under B');
  } finally { restore(); }
});

test('a session id that does not exist says so, instead of "already in the catalog"', async () => {
  // isDuplicateHashError used to treat ANY 409 as a duplicate hash, and
  // PostgREST answers 409 for a foreign-key violation too — so a bad session
  // id produced a message that lied about what went wrong.
  //
  // The id has to be a well-formed uuid that is simply ABSENT. It used to be
  // `'no_such_session'`, which conflates two different answers: Postgres never
  // reaches "no such row" on that input, it refuses to cast it (400). The fake
  // did not check the cast, so this test passed while asserting a 404 the real
  // database does not give. The 400 half is pinned in its own test below.
  const { sources, restore } = withDb();
  try {
    const out = await sources.createSource({ sessionId: uuid(404), layerRole: 'reference' }, SCOPE_A);
    assert.equal(out.ok, false);
    assert.equal(out.status, 404);
    assert.match(out.error, /does not exist in this project/);
    assert.doesNotMatch(out.error, /already in the catalog/, 'it must not blame a duplicate hash');
  } finally { restore(); }
});

test('a session id that is not a uuid at all is a 400, not a 404', async () => {
  // The other half of the pair above, and the reason this file needed both.
  // "I cannot read that id" and "there is no such session" are different
  // answers, and the fake could not tell them apart until filterRows started
  // checking the cast — so the suite was pinning a 404 on a path production
  // returns as a 400.
  const { sources, restore } = withDb();
  try {
    const out = await sources.createSource({ sessionId: 'no_such_session', layerRole: 'reference' }, SCOPE_A);
    assert.equal(out.ok, false);
    assert.equal(out.status, 400);
    assert.match(out.error, /invalid input syntax for type uuid/);
    assert.doesNotMatch(out.error, /does not exist in this project/,
      'a value it could not read must not be reported as an absent row');
  } finally { restore(); }
});

test('a genuine duplicate content hash still says duplicate', async () => {
  // The other half: narrowing the match must not stop it recognising the real
  // thing.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const first = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', contentHash: 'abc123' }, SCOPE_A);
    assert.equal(first.ok, true, first.error);

    const second = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', contentHash: 'abc123' }, SCOPE_A);
    assert.equal(second.ok, false);
    assert.equal(second.status, 409);
    assert.match(second.error, /already in the catalog/);
  } finally { restore(); }
});

test('an unparseable date is a 400, not a silent wipe', async () => {
  // updateSource(id, { recordedAt: 'not a date' }) used to answer ok:true and
  // erase the timestamp the row already had — the only invalid input in these
  // stores that destroyed data and reported success.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const src = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', recordedAt: '2026-08-01T10:00:00Z' }, SCOPE_A);
    assert.equal(src.ok, true, src.error);
    assert.ok(src.data.recordedAt, 'the good date must have been stored');

    const bad = await sources.updateSource(src.data.id, { recordedAt: 'not a date' }, SCOPE_A);
    assert.equal(bad.ok, false, 'a bad date must be refused');
    assert.equal(bad.status, 400);

    // And the value it already had is still there.
    const after = await sources.getSourceById(src.data.id, SCOPE_A);
    assert.equal(after.ok, true, after.error);
    assert.ok(after.data.recordedAt, 'the existing timestamp must not have been wiped');
  } finally { restore(); }
});

test('a bad date is refused on the way in too, on both stores', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const badSession = await sessions.createSession({ title: 'x', recordedAt: 'nonsense' }, SCOPE_A);
    assert.equal(badSession.ok, false);
    assert.equal(badSession.status, 400);

    const session = await seedSession(sessions);
    const badSource = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', recordedAt: 'nonsense' }, SCOPE_A);
    assert.equal(badSource.ok, false);
    assert.equal(badSource.status, 400);
  } finally { restore(); }
});

test('one length rules both write paths — accepted at the limit, refused past it', async () => {
  // It was capped at 200 on create and 1000 on update, so the same value was
  // stored differently depending on how it got there. That was fixed by one
  // shared table of limits; what stayed wrong for another round was the
  // ANSWER at the boundary — both paths truncated and reported success.
  //
  // This test asserts against the row in the database, not against what the
  // stores hand back. An earlier version compared updateSource's return value
  // to createSource's, and both of those have already been through
  // rowToSource, which truncates content_hash to probeLimit('contentHash') on
  // the way OUT. A 400-character write and a 200-character write therefore
  // read back identical and the assertion held either way — review reinstated
  // the exact bug and this test still reported a pass while the stored value
  // went from 200 characters to 400. An assertion that cannot fail is worse
  // than no test on a column the per-project dedupe index is built on.
  const { db, sessions, sources, restore } = withDb();
  try {
    const limit = sources.probeLimit('contentHash');
    const session = await seedSession(sessions);
    const exact = 'h'.repeat(limit);
    const long = 'h'.repeat(limit + 1);

    // Exactly at the limit is a legal value and must land WHOLE — a fix that
    // refuses one character early is the same wrong answer facing the other
    // way.
    const created = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', contentHash: exact }, SCOPE_A);
    assert.equal(created.ok, true, created.error);

    const storedRow = () => db.data.get('video_sources')
      .find((row) => row.id === created.data.id);
    assert.equal(storedRow().content_hash, exact,
      'a hash at exactly the declared length must be stored in full');

    // One character over is a 400 from BOTH paths, naming the field and the
    // limit — not a success that quietly stored something shorter.
    const tooLong = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', contentHash: long }, SCOPE_A);
    assert.equal(tooLong.ok, false, 'createSource must refuse an over-length hash');
    assert.equal(tooLong.status, 400);
    assert.match(tooLong.error, /contentHash/);
    assert.match(tooLong.error, new RegExp(String(limit)));

    const updated = await sources.updateSource(created.data.id, { contentHash: long }, SCOPE_A);
    assert.equal(updated.ok, false, 'updateSource must refuse at the SAME boundary');
    assert.equal(updated.status, 400);

    // And the refusal wrote nothing. A 400 that has already replaced the row
    // is the failure mode this whole ticket is about.
    assert.equal(storedRow().content_hash, exact,
      'a refused update must leave the stored hash untouched');
  } finally { restore(); }
});

test('an over-length hash is refused, not shortened into a false duplicate', async () => {
  // The reason the boundary above is a refusal rather than a trim, reproduced
  // as the user-visible lie it caused: two files with NOTHING in common past
  // the limit, and the second one turned away as a copy of the first.
  const { sessions, sources, restore } = withDb();
  try {
    const limit = sources.probeLimit('contentHash');
    const session = await seedSession(sessions);
    const shared = 'h'.repeat(limit);

    const first = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', contentHash: `${shared}AAA` }, SCOPE_A);
    const second = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference', contentHash: `${shared}ZZZ` }, SCOPE_A);

    for (const [name, res] of [['first', first], ['second', second]]) {
      assert.equal(res.ok, false, `the ${name} over-length hash must be refused`);
      assert.equal(res.status, 400);
      assert.doesNotMatch(res.error, /already in the catalog/,
        'two different files must never be reported as copies of each other');
    }
  } finally { restore(); }
});

// ── The fake now actually orders ────────────────────────────────────────────

test('the fake applies ORDER BY, ascending and descending', () => {
  const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
  const schema = parseSchemaText(`
    create table if not exists public.t (
      id text primary key,
      n integer,
      s text
    );
  `);
  const db = createFakeDb(schema);
  const rows = [
    { id: 'a', n: 2, s: 'beta' },
    { id: 'b', n: 1, s: 'alpha' },
    { id: 'c', n: 3, s: 'gamma' },
  ];
  return (async () => {
    for (const row of rows) {
      await db.sbQuery({ method: 'POST', table: 't', query: 'select=*', body: [row] });
    }
    const asc = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=n.asc' });
    assert.deepEqual(asc.data.map((r) => r.id), ['b', 'a', 'c']);

    const desc = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=n.desc' });
    assert.deepEqual(desc.data.map((r) => r.id), ['c', 'a', 'b']);

    const bare = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=s' });
    assert.deepEqual(bare.data.map((r) => r.id), ['b', 'a', 'c'], 'no direction means ascending');
  })();
});

test('the fake honours nulls first/last, and Postgres defaults', () => {
  const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
  const schema = parseSchemaText('create table if not exists public.t ( id text primary key, n integer );');
  const db = createFakeDb(schema);
  return (async () => {
    for (const row of [{ id: 'a', n: 1 }, { id: 'b', n: null }, { id: 'c', n: 2 }]) {
      await db.sbQuery({ method: 'POST', table: 't', query: 'select=*', body: [row] });
    }
    const ascDefault = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=n.asc' });
    assert.deepEqual(ascDefault.data.map((r) => r.id), ['a', 'c', 'b'], 'ASC defaults to nulls last');

    const descDefault = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=n.desc' });
    assert.deepEqual(descDefault.data.map((r) => r.id), ['b', 'c', 'a'], 'DESC defaults to nulls first');

    const explicit = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=n.asc.nullsfirst' });
    assert.deepEqual(explicit.data.map((r) => r.id), ['b', 'a', 'c']);
  })();
});

test('the fake orders by more than one key', () => {
  const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
  const schema = parseSchemaText('create table if not exists public.t ( id text primary key, g text, n integer );');
  const db = createFakeDb(schema);
  return (async () => {
    for (const row of [
      { id: 'a', g: 'x', n: 2 }, { id: 'b', g: 'x', n: 1 }, { id: 'c', g: 'w', n: 9 },
    ]) {
      await db.sbQuery({ method: 'POST', table: 't', query: 'select=*', body: [row] });
    }
    const out = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=g.asc,n.asc' });
    assert.deepEqual(out.data.map((r) => r.id), ['c', 'b', 'a']);
  })();
});

test('the fake REFUSES an unknown order column, as PostgREST does', () => {
  // The proof review used: pointing a list at order=no_such_column.asc used to
  // pass all 20 tests. Silently ignoring it is what kept the hole open.
  const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
  const schema = parseSchemaText('create table if not exists public.t ( id text primary key );');
  const db = createFakeDb(schema);
  return (async () => {
    const out = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=no_such_column.asc' });
    assert.equal(out.ok, false);
    assert.equal(out.status, 400);
    assert.match(out.error, /no_such_column/);
  })();
});

test('the fake orders BEFORE limiting', () => {
  // Limiting first returns a different SET of rows, not merely a differently
  // sorted one — the classic off-by-a-whole-query mistake.
  const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
  const schema = parseSchemaText('create table if not exists public.t ( id text primary key, n integer );');
  const db = createFakeDb(schema);
  return (async () => {
    for (const row of [{ id: 'a', n: 3 }, { id: 'b', n: 1 }, { id: 'c', n: 2 }]) {
      await db.sbQuery({ method: 'POST', table: 't', query: 'select=*', body: [row] });
    }
    const out = await db.sbQuery({ method: 'GET', table: 't', query: 'select=*&order=n.asc&limit=2' });
    assert.deepEqual(out.data.map((r) => r.id), ['b', 'c'], 'the two SMALLEST, not the first two inserted');
  })();
});

test('sessionId is still not patchable — if that changes, it needs the tenancy check', () => {
  // updateSource does not accept sessionId today, which is why createSource is
  // the only place the ownership check lives. If a later slice makes it
  // patchable without adding the same check, this fails and says why.
  const src = fs.readFileSync(path.join(__dirname, '../../lib/videoSourcesStore.js'), 'utf8');
  const updateBody = src.slice(src.indexOf('async function updateSource'));
  assert.ok(!/next\.session_id/.test(updateBody),
    'updateSource now sets session_id — it must call getSessionById(scope) first, as createSource does');
});

test('a 409 is only a duplicate hash when it actually says so', () => {
  // isDuplicateHashError used to return true for ANY 409, and PostgREST
  // answers 409 for a foreign-key violation too.
  //
  // Tested directly because createSource's tenancy check now catches a missing
  // session BEFORE the insert, leaving this branch reachable only in a race —
  // the session deleted between the check and the write. A break-test proved
  // that: reinstating "any 409" failed nothing through createSource, which
  // means this predicate had no coverage at all.
  const sources = require('../../lib/videoSourcesStore.js');
  const { isDuplicateHashError, isMissingSessionError } = sources;

  const fk = { status: 409, error: 'insert or update on table "video_sources" violates foreign key constraint "video_sources_session_id_fkey" (23503)' };
  assert.equal(isDuplicateHashError(fk), false, 'a foreign-key violation is not a duplicate hash');
  assert.equal(isMissingSessionError(fk), true);

  const dup = { status: 409, error: 'duplicate key value violates unique constraint "idx_video_sources_project_content_hash" (23505)' };
  assert.equal(isDuplicateHashError(dup), true);
  assert.equal(isMissingSessionError(dup), false);

  // A 409 that says neither is neither — it falls through to the raw response
  // rather than being described as something it is not.
  const vague = { status: 409, error: 'conflict' };
  assert.equal(isDuplicateHashError(vague), false);
  assert.equal(isMissingSessionError(vague), false);
});

// ── Review round three on PR #422 ───────────────────────────────────────────
// Five defects, and four of them are the SAME defect the first two rounds
// already sent this back for, in a column the fix did not reach: an invalid
// input that DESTROYS the value it was meant to replace and reports success.
// The date was fixed in round one; the numbers went on doing exactly what the
// date used to do. These tests are written per COLUMN for that reason — the
// class is what recurs, so the coverage has to be exhaustive rather than
// representative.

test('a bad probe number is a 400, and leaves the measured value alone', async () => {
  const { sources, sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource({
      sessionId: session.id, durationS: 61.5, fps: 29.97, width: 1920, height: 1080,
    }, SCOPE_A);
    assert.equal(created.ok, true, created.error);

    // Every number a probe writes. `'N/A'` is precisely what ffprobe hands back
    // for a stream it cannot read, and slices 4/8-6/8 are the only callers.
    for (const [field, junk] of [
      ['durationS', 'N/A'], ['fps', 'N/A'], ['width', 'unknown'], ['height', ''],
    ]) {
      const before = await sources.getSourceById(created.data.id, SCOPE_A);
      const res = await sources.updateSource(created.data.id, { [field]: junk }, SCOPE_A);
      if (junk === '') {
        // A blank string is a legitimate "clear this", not junk — asserted here
        // so the boundary is pinned rather than assumed.
        assert.equal(res.ok, true, `${field}: '' should clear, not fail`);
        continue;
      }
      assert.equal(res.ok, false, `${field}: junk was accepted`);
      assert.equal(res.status, 400, `${field}: junk must be a 400, not a silent wipe`);
      assert.match(res.error, /must be a number/);

      const after = await sources.getSourceById(created.data.id, SCOPE_A);
      assert.equal(after.data[field], before.data[field],
        `${field}: the measured value was destroyed by a refused write`);
    }
  } finally { restore(); }
});

test('a bad probe number is refused on the way IN too, not only on update', async () => {
  const { sources, sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    for (const field of ['durationS', 'fps', 'width', 'height']) {
      const res = await sources.createSource({ sessionId: session.id, [field]: 'N/A' }, SCOPE_A);
      assert.equal(res.ok, false, `${field}: junk was written on create`);
      assert.equal(res.status, 400);
    }
    // And nothing landed while being refused.
    const listed = await sources.listSources(100, SCOPE_A);
    assert.equal(listed.data.length, 0, 'a refused create still inserted a row');
  } finally { restore(); }
});

test('numberOrError refuses what Number() would have coerced', () => {
  const { numberOrError, integerOrError } = require('../../lib/videoSourcesStore.js');
  // Number(true) is 1, Number([]) is 0, Number(['5']) is 5 — every one of those
  // is a confident wrong value arriving through a coercion nobody asked for.
  for (const junk of [true, false, [], ['5'], {}, NaN, Infinity, 'N/A', '12px']) {
    assert.equal(numberOrError(junk, 'x').ok, false, `${JSON.stringify(junk)} was accepted`);
  }
  // Absent and blank are a genuine null; a numeric string is a number.
  for (const blank of [undefined, null, '', '   ']) {
    assert.deepEqual(numberOrError(blank, 'x'), { ok: true, value: null });
  }
  assert.deepEqual(numberOrError('61.5', 'x'), { ok: true, value: 61.5 });
  assert.deepEqual(numberOrError(-3, 'x'), { ok: true, value: -3 });
  assert.deepEqual(integerOrError('29.6', 'x'), { ok: true, value: 30 });
});

test('an unmeasured sync offset stays NULL, because 0 is a claim', async () => {
  const { sources, sessions, db, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource({ sessionId: session.id }, SCOPE_A);
    assert.equal(created.ok, true, created.error);

    // 0 would mean "these two tracks are already perfectly in sync", which is
    // an answer. Nothing has measured this file yet, so the honest value is
    // "we do not know" — and the column has to be able to hold it.
    const [row] = db.data.get('video_sources');
    assert.equal(row.sync_offset_ms, null, 'an unmeasured offset was written as 0');
    assert.equal(created.data.syncOffsetMs, null, 'the row reader turned a null offset back into 0');

    const measured = await sources.updateSource(created.data.id, { syncOffsetMs: 250 }, SCOPE_A);
    assert.equal(measured.data.syncOffsetMs, 250);
  } finally { restore(); }
});

test('a bad sync offset is a 400, not a confident zero', async () => {
  const { sources, sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource({ sessionId: session.id, syncOffsetMs: 250 }, SCOPE_A);
    assert.equal(created.data.syncOffsetMs, 250);

    const res = await sources.updateSource(created.data.id, { syncOffsetMs: 'unknown' }, SCOPE_A);
    assert.equal(res.ok, false, 'junk offset was accepted');
    assert.equal(res.status, 400);

    const after = await sources.getSourceById(created.data.id, SCOPE_A);
    assert.equal(after.data.syncOffsetMs, 250, 'a measured offset was replaced by 0');

    // And on the way in.
    const onCreate = await sources.createSource(
      { sessionId: session.id, syncOffsetMs: 'unknown' }, SCOPE_A
    );
    assert.equal(onCreate.ok, false);
    assert.equal(onCreate.status, 400);
  } finally { restore(); }
});

test('the offset column can hold "not measured yet"', () => {
  const schema = parseSchemaFile(SQL_PATH);
  const offset = schema.tables.get('video_sources').columns.get('sync_offset_ms');
  assert.equal(offset.notNull, false,
    'sync_offset_ms is not null, so an unmeasured offset has to be written as 0 — a claim, not a blank');
  assert.equal(offset.default, null,
    'sync_offset_ms defaults to a value, so an omitted offset still arrives as a measurement');
});

test('a bad sync confidence is a 400, not an erased measurement', async () => {
  const { sessions, restore } = withDb();
  try {
    const created = await sessions.createSession({ title: 'A talk', syncConfidence: 0.92 }, SCOPE_A);
    assert.equal(created.data.syncConfidence, 0.92);

    const res = await sessions.updateSession(created.data.id, { syncConfidence: 'high' }, SCOPE_A);
    assert.equal(res.ok, false, "'high' was accepted as a confidence");
    assert.equal(res.status, 400);

    const after = await sessions.getSessionById(created.data.id, SCOPE_A);
    assert.equal(after.data.syncConfidence, 0.92, 'a measured confidence was erased by a refused write');

    const onCreate = await sessions.createSession({ title: 'B', syncConfidence: 'high' }, SCOPE_A);
    assert.equal(onCreate.ok, false);
    assert.equal(onCreate.status, 400);
  } finally { restore(); }
});

test('an out-of-range confidence is still clamped, which is a different judgement', () => {
  // 1.4 is a legible answer from a sync pass that over-normalised, and the real
  // hazard is it being read as a percentage later. 'high' is not an answer at
  // all. The two are deliberately handled differently; this pins that.
  const { confidenceOrError } = require('../../lib/videoSessionsStore.js');
  assert.deepEqual(confidenceOrError(1.4, 'c'), { ok: true, value: 1 });
  assert.deepEqual(confidenceOrError(-2, 'c'), { ok: true, value: 0 });
  assert.equal(confidenceOrError('high', 'c').ok, false);
  assert.equal(confidenceOrError(true, 'c').ok, false);
  assert.deepEqual(confidenceOrError(null, 'c'), { ok: true, value: null });
});

test('a database failure is NOT reported as "that session does not exist"', async () => {
  // `if (!owner.ok || !owner.data)` was true for a Supabase 500, a timeout and
  // an auth failure just as much as for a missing row — so a database that was
  // briefly down told the caller their session did not exist. That is a
  // message that lies about what went wrong, which is what round one sent this
  // back for, appearing inside the code written to fix round one.
  const { sources, sessions, restore } = withDb((real) => async (options) => {
    if (options.method === 'GET' && options.table === 'video_sessions') {
      return { ok: false, status: 500, error: 'upstream connect error or disconnect/reset before headers' };
    }
    return real(options);
  });
  try {
    // The session genuinely exists; only the READ is broken.
    const res = await sources.createSource({ sessionId: uuid(1) }, SCOPE_A);
    assert.equal(res.ok, false);
    assert.equal(res.status, 500, 'a database failure was reported as a 404 "no such session"');
    assert.match(res.error, /upstream connect/);
    assert.doesNotMatch(String(res.error), /does not exist in this project/);
    assert.equal(typeof sessions.createSession, 'function');
  } finally { restore(); }
});

test('a genuinely missing session is still a 404 that says so', async () => {
  // A well-formed uuid that is absent — see the pair above for why the id may
  // not be `'no-such-session'`: that input never reaches "missing" in Postgres.
  const { sources, restore } = withDb();
  try {
    const res = await sources.createSource({ sessionId: uuid(909) }, SCOPE_A);
    assert.equal(res.ok, false);
    assert.equal(res.status, 404);
    assert.match(res.error, /does not exist in this project/);
  } finally { restore(); }
});

// ── The fake now enforces the constraints it reads ──────────────────────────
// Its own header promised it "refuses loudly rather than ignoring". That was
// not true: parseColumn read inline `primary key`, `unique` and `references`
// straight past. It is reusable infrastructure for Studio slices 2/8-8/8, so a
// later slice testing "the same id cannot be used twice" would have passed
// while enforcing nothing.

test('the fake rejects a duplicate primary key, as Postgres does', async () => {
  const schema = parseSchemaFile(SQL_PATH);
  const db = createFakeDb(schema);
  const row = { id: uuid(77), project_id: 'proj_a', title: 'A talk' };

  const first = await db.sbQuery({ method: 'POST', table: 'video_sessions', query: 'select=*', body: [row] });
  assert.equal(first.ok, true, first.error);

  const second = await db.sbQuery({ method: 'POST', table: 'video_sessions', query: 'select=*', body: [row] });
  assert.equal(second.ok, false, 'the same primary key was inserted twice');
  assert.equal(second.status, 409);
  assert.match(second.error, /23505/);
});

test('the fake rejects a session_id that points at nothing, as Postgres does', async () => {
  const schema = parseSchemaFile(SQL_PATH);
  const db = createFakeDb(schema);

  const res = await db.sbQuery({
    method: 'POST',
    table: 'video_sources',
    query: 'select=*',
    body: [{ project_id: 'proj_a', session_id: uuid(404) }],
  });
  assert.equal(res.ok, false, 'a dangling foreign key was accepted');
  assert.equal(res.status, 409, 'PostgREST answers 409 for a foreign-key violation');
  assert.match(res.error, /23503/);
  // The exact shape lib/videoSourcesStore.js reads, so that branch is tested
  // against a message it will actually see.
  const { isMissingSessionError, isDuplicateHashError } = require('../../lib/videoSourcesStore.js');
  assert.equal(isMissingSessionError(res), true);
  assert.equal(isDuplicateHashError(res), false);

  // A null session_id is not a violation — Postgres does not check a null FK.
  const orphan = await db.sbQuery({
    method: 'POST', table: 'video_sources', query: 'select=*', body: [{ project_id: 'proj_a' }],
  });
  assert.equal(orphan.ok, true, orphan.error);
});

test('a PATCH cannot move a row onto a session that is not there either', async () => {
  const schema = parseSchemaFile(SQL_PATH);
  const db = createFakeDb(schema);
  await db.sbQuery({
    method: 'POST', table: 'video_sessions', query: 'select=*',
    body: [{ id: uuid(1), project_id: 'proj_a', title: 'A talk' }],
  });
  const seeded = await db.sbQuery({
    method: 'POST', table: 'video_sources', query: 'select=*',
    body: [{ id: uuid(2), project_id: 'proj_a', session_id: uuid(1) }],
  });
  assert.equal(seeded.ok, true, seeded.error);
  const res = await db.sbQuery({
    method: 'PATCH', table: 'video_sources', query: `id=eq.${uuid(2)}&select=*`,
    body: { session_id: uuid(999) },
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /23503/);
});

test('the SQL declares the cascade, and the fake says it does not cover it', async () => {
  const schema = parseSchemaFile(SQL_PATH);
  const sourceTable = schema.tables.get('video_sources');
  const fk = (sourceTable.foreignKeys || []).find((key) => key.column === 'session_id');
  assert.ok(fk, 'video_sources.session_id no longer declares a foreign key');
  assert.equal(fk.refTable, 'video_sessions');
  assert.equal(fk.onDelete, 'cascade');

  // Declared and NOT exercised. The fake refuses out loud rather than letting a
  // later slice believe cascade behaviour is under test here.
  //
  // The refusal is on video_sessionS — the PARENT, the table whose deletion is
  // what would cascade. This assertion used to name video_sources, which is the
  // child and which nothing references, so deleting from it cascades nothing
  // and there was never anything to refuse. It passed because the fake refused
  // EVERY delete; once DELETE was implemented for tables nothing points at
  // (2026-08-29, Connections 1/7), the assertion was left proving nothing about
  // cascade. Same table, same promise, now aimed at the case it is about.
  const db = createFakeDb(schema);
  await assert.rejects(
    () => db.sbQuery({ method: 'DELETE', table: 'video_sessions', query: 'id=eq.x' }),
    /cascade/i
  );

  // ...and the child, which nothing references, deletes ordinarily. A real
  // uuid, because the fake type-checks filter values the way PostgREST does.
  const child = await db.sbQuery({
    method: 'DELETE', table: 'video_sources', query: `id=eq.${uuid(1)}`,
  });
  assert.equal(child.ok, true, child.error);
  assert.equal(child.status, 204, 'no representation asked for, so PostgREST answers 204');
});

test('an inline unique is enforced, and nulls do not collide', async () => {
  const schema = parseSchemaText(`
    create table if not exists public.widgets (
      id      uuid primary key default gen_random_uuid(),
      slug    text unique,
      name    text not null default ''
    );
    alter table public.widgets enable row level security;
  `);
  const db = createFakeDb(schema);
  const insert = (body) => db.sbQuery({ method: 'POST', table: 'widgets', query: 'select=*', body: [body] });

  assert.equal((await insert({ slug: 'a' })).ok, true);
  const clash = await insert({ slug: 'a' });
  assert.equal(clash.ok, false, 'a duplicate unique value was accepted');
  assert.match(clash.error, /23505/);

  // Postgres allows many nulls in a unique column.
  assert.equal((await insert({})).ok, true);
  assert.equal((await insert({})).ok, true, 'two null slugs collided, which Postgres would allow');
});

test('the fake REFUSES a column clause it does not implement', () => {
  // The point of the rewrite: an unrecognised clause can no longer be read
  // past in silence. Each of these used to parse "fine" and enforce nothing.
  const cases = [
    'total integer generated always as (1) stored',
    "n integer check (n >= 0)",
    'ref uuid references',
    'name text collate "C"',
  ];
  for (const column of cases) {
    assert.throws(
      () => parseSchemaText(`create table if not exists public.t (\n  id uuid primary key,\n  ${column}\n);`),
      /sqlSchemaFake:/,
      `"${column}" was parsed without complaint`
    );
  }
});

test('alter column drop not null / drop default is applied, and stays idempotent', () => {
  const schema = parseSchemaText(`
    create table if not exists public.widgets (
      id     uuid primary key default gen_random_uuid(),
      count  integer not null default 0
    );
    alter table public.widgets alter column count drop not null;
    alter table public.widgets alter column count drop default;
  `);
  const count = schema.tables.get('widgets').columns.get('count');
  assert.equal(count.notNull, false);
  assert.equal(count.default, null);
});

// ── Round four: two writes that succeeded while storing something false ─────
// Both are the same class the three rounds before this one were spent on — an
// answer of ok:true over a row that is now wrong.

test('updateSession REFUSES a programme-audio source belonging to another project', async () => {
  // There is deliberately no foreign key on program_audio_source_id (a second
  // FK back would be a cycle), so the store is the ONLY thing that can catch
  // this — and it wasn't looking. Review reproduced it live: project A pointed
  // its session's programme audio at project B's source and got ok:true/200.
  // Then B deletes that source and A's session points at nothing.
  const { sessions, sources, restore } = withDb();
  try {
    const mine = await seedSession(sessions, SCOPE_A, 'My talk');
    const theirs = await seedSession(sessions, SCOPE_B, 'Their talk');
    const theirSource = await sources.createSource(
      { sessionId: theirs.id, layerRole: 'reference' }, SCOPE_B
    );
    assert.equal(theirSource.ok, true, theirSource.error);

    const res = await sessions.updateSession(
      mine.id, { programAudioSourceId: theirSource.data.id }, SCOPE_A
    );
    assert.equal(res.ok, false, 'a cross-tenant programme-audio pointer was stored');
    assert.equal(res.status, 404);
    assert.match(res.error, /does not exist in this project/);

    // Read it back rather than trusting the refusal: nothing may have landed.
    const after = await sessions.getSessionById(mine.id, SCOPE_A);
    assert.equal(after.ok, true, after.error);
    assert.equal(after.data.programAudioSourceId, '', 'the pointer was written anyway');
  } finally { restore(); }
});

test('updateSession ACCEPTS a source in its own project, and still allows clearing it', async () => {
  // The other half: the check must not make the legitimate write impossible.
  const { sessions, sources, restore } = withDb();
  try {
    const mine = await seedSession(sessions, SCOPE_A, 'My talk');
    const mySource = await sources.createSource(
      { sessionId: mine.id, layerRole: 'reference' }, SCOPE_A
    );
    assert.equal(mySource.ok, true, mySource.error);

    const set = await sessions.updateSession(
      mine.id, { programAudioSourceId: mySource.data.id }, SCOPE_A
    );
    assert.equal(set.ok, true, set.error);
    assert.equal(set.data.programAudioSourceId, mySource.data.id);

    const cleared = await sessions.updateSession(mine.id, { programAudioSourceId: null }, SCOPE_A);
    assert.equal(cleared.ok, true, cleared.error);
    assert.equal(cleared.data.programAudioSourceId, '');
  } finally { restore(); }
});

test('a database failure resolving the programme audio is NOT "no such source"', async () => {
  // Same lesson as the session check on createSource: only a genuine 404 is a
  // 404. A 500 reported as "that source does not exist" is a message that lies
  // about what went wrong.
  const { sessions, sources, restore } = withDb((real) => {
    let sessionSeeded = false;
    return async (options) => {
      if (options.method === 'GET' && options.table === 'video_sources' && sessionSeeded) {
        return { ok: false, status: 500, error: 'upstream connect error or disconnect/reset before headers' };
      }
      if (options.method === 'POST' && options.table === 'video_sources') sessionSeeded = true;
      return real(options);
    };
  });
  try {
    const mine = await seedSession(sessions, SCOPE_A, 'My talk');
    const mySource = await sources.createSource({ sessionId: mine.id }, SCOPE_A);
    assert.equal(mySource.ok, true, mySource.error);

    const res = await sessions.updateSession(
      mine.id, { programAudioSourceId: mySource.data.id }, SCOPE_A
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 500, 'a database failure was reported as a 404 "no such source"');
    assert.doesNotMatch(String(res.error), /does not exist in this project/);
  } finally { restore(); }
});

test('a non-string contentHash is a 400, not the string "[object Object]"', async () => {
  // safeText String-coerced anything, so `{}` was stored as '[object Object]'
  // under ok:true — and the next genuinely different file in that project was
  // then turned away 409 "already in the catalog", which is simply untrue.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions, SCOPE_A);
    const junk = await sources.createSource(
      { sessionId: session.id, contentHash: {} }, SCOPE_A
    );
    assert.equal(junk.ok, false, "'[object Object]' was stored as a content hash");
    assert.equal(junk.status, 400);
    assert.match(junk.error, /contentHash must be text/);

    // The consequence the refusal prevents: two unrelated files colliding.
    const first = await sources.createSource(
      { sessionId: session.id, contentHash: 'hash-of-file-one' }, SCOPE_A
    );
    assert.equal(first.ok, true, first.error);
    const second = await sources.createSource(
      { sessionId: session.id, contentHash: 'hash-of-file-two' }, SCOPE_A
    );
    assert.equal(second.ok, true, 'a different file was rejected as a duplicate');
  } finally { restore(); }
});

test('a non-string contentHash on UPDATE leaves the stored hash alone', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions, SCOPE_A);
    const created = await sources.createSource(
      { sessionId: session.id, contentHash: 'the-real-hash' }, SCOPE_A
    );
    assert.equal(created.ok, true, created.error);

    const res = await sources.updateSource(created.data.id, { contentHash: ['x'] }, SCOPE_A);
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);

    const after = await sources.getSourceById(created.data.id, SCOPE_A);
    assert.equal(after.data.contentHash, 'the-real-hash', 'the measured hash was overwritten');
  } finally { restore(); }
});

test('every probe text field refuses junk, and a number is still legible text', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions, SCOPE_A);
    for (const field of ['codec', 'deviceLane', 'localPath', 'proxyPath', 'driveFileId']) {
      const res = await sources.createSource(
        { sessionId: session.id, [field]: true }, SCOPE_A
      );
      assert.equal(res.ok, false, `${field} accepted a boolean`);
      assert.equal(res.status, 400);
    }
    // A device lane of 2 is text a person can read; refusing it would be
    // pedantry rather than protection.
    const numeric = await sources.createSource(
      { sessionId: session.id, deviceLane: 2 }, SCOPE_A
    );
    assert.equal(numeric.ok, true, numeric.error);
    assert.equal(numeric.data.deviceLane, '2');
  } finally { restore(); }
});

test('rowToSource takes every probe length from probeLimit, not from a literal', () => {
  // PROBE_TEXT_FIELDS + probeLimit() exist so ONE number governs each column.
  // The reader still wrote 1000/100/300 by hand, which is harmless only while
  // the numbers agree: raise localPath to 4000 and a full path would be stored
  // and read back truncated — the exact round-trip mismatch that table killed.
  const src = fs.readFileSync(path.join(__dirname, '../../lib/videoSourcesStore.js'), 'utf8');
  const reader = src.slice(src.indexOf('function rowToSource'), src.indexOf('function isDuplicateHashError'));
  for (const column of ['drive_file_id', 'content_hash', 'codec', 'device_lane', 'local_path', 'proxy_path']) {
    const line = reader.split('\n').find((text) => text.includes(`row.${column}`));
    assert.ok(line, `rowToSource no longer reads ${column}`);
    assert.match(line, /probeLimit\(/, `rowToSource hard-codes the length for ${column}: ${line.trim()}`);
  }
});

// ── The fake's own four holes ───────────────────────────────────────────────

test('the fake refuses an unknown PATCH column even when NO rows match', async () => {
  // The check sat inside the per-row loop, so a filter matching nothing
  // answered ok:true/200/[] where PostgREST answers 400 — and a filter
  // matching nothing is exactly the shape of every cross-project test here,
  // so a typo'd column name in one of those would have shipped green.
  const { db, restore } = withDb();
  try {
    const res = await db.sbQuery({
      method: 'PATCH',
      table: 'video_sessions',
      query: `id=eq.${uuid(31337)}&select=*`,
      body: { no_such_column: 'x' },
    });
    assert.equal(res.ok, false, 'a typo\'d column passed because nothing matched the filter');
    assert.equal(res.status, 400);
    assert.match(res.error, /no_such_column/);
  } finally { restore(); }
});

test('the fake refuses a value that does not fit the column type', async () => {
  const { db, restore } = withDb();
  try {
    const badUuid = await db.sbQuery({
      method: 'POST',
      table: 'video_sessions',
      query: 'select=*',
      body: [{ id: 'not-a-uuid-at-all', project_id: 'proj_a' }],
    });
    assert.equal(badUuid.ok, false, 'a non-uuid landed in a uuid column');
    assert.equal(badUuid.status, 400);
    assert.match(badUuid.error, /invalid input syntax for type uuid/);

    const badText = await db.sbQuery({
      method: 'POST',
      table: 'video_sessions',
      query: 'select=*',
      body: [{ project_id: 'proj_a', title: { a: 1 } }],
    });
    assert.equal(badText.ok, false, 'an object landed in a text column');
    assert.match(badText.error, /invalid input syntax for type text/);

    const badNumber = await db.sbQuery({
      method: 'POST',
      table: 'video_sources',
      query: 'select=*',
      body: [{ project_id: 'proj_a', width: 'wide' }],
    });
    assert.equal(badNumber.ok, false, 'a word landed in an integer column');
    assert.match(badNumber.error, /invalid input syntax for type integer/);

    const badDate = await db.sbQuery({
      method: 'POST',
      table: 'video_sessions',
      query: 'select=*',
      body: [{ project_id: 'proj_a', recorded_at: 'someday' }],
    });
    assert.equal(badDate.ok, false, 'an unparseable date landed in a timestamptz column');
  } finally { restore(); }
});

test('the fake REFUSES a declared type it cannot check, rather than reading past it', () => {
  // Same bargain as the unsupported column clause above: a check that quietly
  // does not run is worse than no check, because the green run is taken as
  // proof. A later Studio slice adding an `inet` or an array column has to
  // teach the fake what "valid" means for it.
  assert.throws(
    () => parseSchemaText('create table if not exists public.t ( id uuid primary key, addr inet );'),
    /sqlSchemaFake:.*inet/,
    'an unenforceable column type was accepted in silence'
  );
});

test('a generated id is uuid-shaped, and two of them differ', async () => {
  const { sessions, restore } = withDb();
  try {
    const first = await seedSession(sessions, SCOPE_A, 'One');
    const second = await seedSession(sessions, SCOPE_A, 'Two');
    assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.notEqual(first.id, second.id);
  } finally { restore(); }
});

// ── Round five ──────────────────────────────────────────────────────────────
// Six ways a write could still succeed and store something other than what it
// was given. Each of these was reproduced against real local Postgres before
// it was fixed; each test below was then broken on purpose to prove it fails.

test('updateSource applies snake_case keys instead of dropping them silently', async () => {
  // The reported failure exactly: state and width applied, duration_s ignored,
  // under ok:true/200. Slices 4/8-6/8 write probe output under the COLUMN
  // names, so this was aimed at the only callers this table will ever have.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource(
      { sessionId: session.id, durationS: 61.5 }, SCOPE_A
    );
    assert.equal(created.ok, true, created.error);

    const patched = await sources.updateSource(
      created.data.id, { state: 'probed', duration_s: 99.5, width: 1920 }, SCOPE_A
    );
    assert.equal(patched.ok, true, patched.error);
    assert.equal(patched.data.state, 'probed');
    assert.equal(patched.data.width, 1920);
    assert.equal(patched.data.durationS, 99.5, 'duration_s was accepted and then dropped');

    // Read it back rather than trusting the write's own answer.
    const reread = await sources.getSourceById(created.data.id, SCOPE_A);
    assert.equal(reread.data.durationS, 99.5, 'the stored row kept the OLD duration');
  } finally { restore(); }
});

test('updateSession applies snake_case keys too — the same asymmetry', async () => {
  const { sessions, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const patched = await sessions.updateSession(
      session.id, { state: 'synced', sync_confidence: 0.92, recorded_at: '2026-08-26' }, SCOPE_A
    );
    assert.equal(patched.ok, true, patched.error);
    assert.equal(patched.data.syncConfidence, 0.92, 'sync_confidence was dropped');
    assert.equal(patched.data.recordedAt, '2026-08-26T00:00:00.000Z', 'recorded_at was dropped');
  } finally { restore(); }
});

test('an unknown field is a 400, not a 200 that ignores it', async () => {
  // The other half: the casing fix saves the common spelling, this saves the
  // typo. Mixed in with one good key, an unrecognised key used to ride along
  // under a 200 because the patch was not empty and nothing looked at the rest.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const created = await sources.createSource({ sessionId: session.id }, SCOPE_A);

    const typo = await sources.updateSource(
      created.data.id, { state: 'probed', durationSec: 99.5 }, SCOPE_A
    );
    assert.equal(typo.ok, false, 'a typo\'d field name was silently discarded');
    assert.equal(typo.status, 400);
    assert.match(typo.error, /durationSec/);

    // ...and nothing was written, so the good key did not land either.
    const reread = await sources.getSourceById(created.data.id, SCOPE_A);
    assert.equal(reread.data.state, 'new', 'a refused patch still wrote part of itself');

    const onSession = await sessions.updateSession(session.id, { titel: 'typo' }, SCOPE_A);
    assert.equal(onSession.ok, false);
    assert.match(onSession.error, /titel/);

    const onCreate = await sessions.createSession({ title: 'x', colour: 'red' }, SCOPE_A);
    assert.equal(onCreate.ok, false, 'create ignored an unknown field');
    assert.match(onCreate.error, /colour/);
  } finally { restore(); }
});

test('the same field in both casings with different values is refused', async () => {
  // `??` preferred camelCase, which is a coin-toss dressed as a rule — one of
  // the two values was going to be discarded under a 200.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const conflict = await sources.createSource(
      { sessionId: session.id, durationS: 1, duration_s: 2 }, SCOPE_A
    );
    assert.equal(conflict.ok, false, 'one of two conflicting values was silently chosen');
    assert.equal(conflict.status, 400);
    assert.match(conflict.error, /supplied twice/);

    // The same value twice is not a conflict — it is one answer, said twice.
    const agreed = await sources.createSource(
      { sessionId: session.id, durationS: 2, duration_s: 2 }, SCOPE_A
    );
    assert.equal(agreed.ok, true, agreed.error);
    assert.equal(agreed.data.durationS, 2);
  } finally { restore(); }
});

test('programme audio must belong to THIS session, not merely this project', async () => {
  // The round-four fix stopped project A pointing at project B. One session
  // over, inside the same project, still landed ok:true/200 — and there is no
  // foreign key on this column to catch the dangling pointer afterwards.
  const { sessions, sources, restore } = withDb();
  try {
    const mine = await seedSession(sessions, SCOPE_A, 'Mine');
    const theirs = await seedSession(sessions, SCOPE_A, 'Another of mine');
    const theirAudio = await sources.createSource(
      { sessionId: theirs.id, layerRole: 'reference' }, SCOPE_A
    );
    assert.equal(theirAudio.ok, true, theirAudio.error);

    const crossed = await sessions.updateSession(
      mine.id, { programAudioSourceId: theirAudio.data.id }, SCOPE_A
    );
    assert.equal(crossed.ok, false, 'a session pointed its audio at another session\'s file');
    assert.equal(crossed.status, 400);
    assert.match(crossed.error, /belong to this session/);

    // Its own source is still accepted — the check is not just refusing everything.
    const ownAudio = await sources.createSource({ sessionId: mine.id }, SCOPE_A);
    const fine = await sessions.updateSession(
      mine.id, { programAudioSourceId: ownAudio.data.id }, SCOPE_A
    );
    assert.equal(fine.ok, true, fine.error);
    assert.equal(fine.data.programAudioSourceId, ownAudio.data.id);
  } finally { restore(); }
});

test('a timestamp that is not a date is a 400, not an invented instant', async () => {
  // `recordedAt: 0` stored 2000-01-01T07:00:00Z under ok:true — a real instant,
  // from a number that is not a date at all, via new Date()'s fallback parser.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    for (const junk of [0, true, {}, [], 'someday', '26/08/2026']) {
      const created = await sources.createSource(
        { sessionId: session.id, recordedAt: junk }, SCOPE_A
      );
      assert.equal(created.ok, false, `recordedAt: ${JSON.stringify(junk)} was accepted`);
      assert.equal(created.status, 400);

      const onSession = await sessions.createSession({ title: 'x', recordedAt: junk }, SCOPE_A);
      assert.equal(onSession.ok, false, `createSession accepted ${JSON.stringify(junk)}`);
    }
  } finally { restore(); }
});

test('a date that does not exist is refused, not rolled over into one that does', () => {
  // new Date() does not reject these; it rolls them over, so 2026-02-30 came
  // back as 2 March — a real instant, silently not the one asked for.
  const { timestampOrError } = require('../../lib/storeInput.js');
  for (const impossible of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-08-26T25:00:00']) {
    const parsed = timestampOrError(impossible, 'recordedAt');
    assert.equal(parsed.ok, false, `${impossible} was quietly turned into another date`);
  }
  assert.equal(
    timestampOrError('2028-02-29', 'recordedAt').value, '2028-02-29T00:00:00.000Z',
    '29 February in a leap year is a real date'
  );
});

test('a zoneless timestamp is read as UTC, so two machines store one instant', () => {
  // `new Date('2026-08-26T12:00:00')` uses the MACHINE's zone, so the same
  // string written from the Mac Mini and the MacBook stored different instants.
  const { timestampOrError } = require('../../lib/storeInput.js');
  assert.equal(timestampOrError('2026-08-26T12:00:00', 'recordedAt').value, '2026-08-26T12:00:00.000Z');
  assert.equal(timestampOrError('2026-08-26 12:00:00', 'recordedAt').value, '2026-08-26T12:00:00.000Z');
  assert.equal(timestampOrError('2026-08-26', 'recordedAt').value, '2026-08-26T00:00:00.000Z');
  // An explicit zone is still honoured — this is not "ignore the offset".
  assert.equal(timestampOrError('2026-08-26T12:00:00+02:00', 'recordedAt').value, '2026-08-26T10:00:00.000Z');
});

// ── The fake's own promises ─────────────────────────────────────────────────
// It is billed as reusable infrastructure for slices 2/8-8/8, and its header
// promises it throws rather than reading past a rule it does not implement.

test('the fake honours Prefer: return=representation, so forgetting it FAILS here', async () => {
  const { db, restore } = withDb();
  try {
    const withHeader = await db.sbQuery({
      method: 'POST',
      table: 'video_sessions',
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [{ project_id: 'proj_a', title: 'With' }],
    });
    assert.equal(withHeader.status, 201);
    assert.equal(withHeader.data.length, 1, 'the representation was not returned');

    // PostgREST answers 201 with an EMPTY BODY here; lib/supabase.js turns that
    // into data:null. A store reading res.data[0] then 404s in production.
    const without = await db.sbQuery({
      method: 'POST',
      table: 'video_sessions',
      query: 'select=*',
      body: [{ project_id: 'proj_a', title: 'Without' }],
    });
    assert.equal(without.ok, true);
    assert.equal(without.status, 201);
    assert.equal(without.data, null, 'the fake invented a body PostgREST would not send');

    // ...and PATCH answers 204, not 200.
    const patched = await db.sbQuery({
      method: 'PATCH',
      table: 'video_sessions',
      query: 'project_id=eq.proj_a',
      body: { title: 'Renamed' },
    });
    assert.equal(patched.status, 204, 'a minimal PATCH must be 204 with no body');
    assert.equal(patched.data, null);
  } finally { restore(); }
});

test('the fake throws on a header or Prefer token it does not implement', async () => {
  const { db, restore } = withDb();
  try {
    await assert.rejects(
      () => db.sbQuery({ method: 'GET', table: 'video_sessions', headers: { Range: '0-9' } }),
      /not implemented/,
      'an unimplemented header was accepted and ignored'
    );
    await assert.rejects(
      () => db.sbQuery({
        method: 'POST', table: 'video_sessions', body: [{ project_id: 'proj_a', title: 'x' }],
        // Was `resolution=merge-duplicates` until Studio Phase 2 · 1 of 6
        // (86bcdejyr) implemented upserts, and until SC-991 implemented
        // ignore-duplicates; `handling=strict` is not implemented.
        headers: { Prefer: 'handling=strict' },
      }),
      /Prefer token/,
      'an unimplemented Prefer token was read past'
    );
  } finally { restore(); }
});

test("the fake evaluates the WHOLE or= filter, owner_user_id included", async () => {
  // lib/projectScope.js emits
  //   (project_id.eq.X,and(project_id.is.null,or(owner_user_id.eq.U,owner_user_id.is.null)))
  // and the fake used to treat project_id.is.null as unconditionally allowed,
  // never looking at owner_user_id — over-permissive in the tenancy direction.
  const schema = parseSchemaText(`
    create table if not exists public.legacy (
      id uuid primary key default gen_random_uuid(),
      project_id text,
      owner_user_id text,
      title text not null default ''
    );
    alter table public.legacy enable row level security;
  `);
  const db = createFakeDb(schema);
  const insert = (row) => db.sbQuery({
    method: 'POST', table: 'legacy', query: 'select=*',
    headers: { Prefer: 'return=representation' }, body: [row],
  });
  await insert({ project_id: 'proj_a', owner_user_id: 'user_1', title: 'mine, tenanted' });
  await insert({ project_id: null, owner_user_id: 'user_1', title: 'mine, legacy' });
  await insert({ project_id: null, owner_user_id: 'user_9', title: "SOMEONE ELSE'S legacy" });
  await insert({ project_id: null, owner_user_id: null, title: 'nobody\'s legacy' });

  const or = '(project_id.eq.proj_a,and(project_id.is.null,or(owner_user_id.eq.user_1,owner_user_id.is.null)))';
  const res = await db.sbQuery({ method: 'GET', table: 'legacy', query: `select=*&or=${or}` });
  const titles = res.data.map((row) => row.title).sort();
  assert.deepEqual(titles, ["mine, legacy", "mine, tenanted", "nobody's legacy"].sort());
  assert.ok(
    !titles.includes("SOMEONE ELSE'S legacy"),
    "another user's legacy row was returned — the tenancy filter was half-read"
  );
});

test('the fake throws on an or= shape it cannot parse, rather than guessing', async () => {
  const { db, restore } = withDb();
  try {
    await assert.rejects(
      () => db.sbQuery({
        method: 'GET', table: 'video_sessions', query: 'select=*&or=(title.like.*talk*)',
      }),
      /unsupported or= condition/,
      'an unreadable condition was silently treated as no filter'
    );
    await assert.rejects(
      () => db.sbQuery({
        method: 'GET', table: 'video_sessions', query: 'select=*&or=project_id.eq.proj_a',
      }),
      /parenthesised/,
      'PostgREST would read this as a column name, and the fake pretended otherwise'
    );
  } finally { restore(); }
});

test('two NULLs do not collide in a unique index — SQL says NULL != NULL', async () => {
  // String()-comparison made two nulls equal as the text 'null', inventing a
  // constraint Postgres does not have. The inline `unique` path dodged this via
  // its own predicate; the named `create unique index` path — the one slice 2/8
  // inherits — did not.
  const schema = parseSchemaText(`
    create table if not exists public.things (
      id uuid primary key default gen_random_uuid(),
      project_id text not null,
      content_hash text
    );
    create unique index if not exists idx_things_hash on public.things (project_id, content_hash);
    alter table public.things enable row level security;
  `);
  const db = createFakeDb(schema);
  const insert = (row) => db.sbQuery({
    method: 'POST', table: 'things', query: 'select=*',
    headers: { Prefer: 'return=representation' }, body: [row],
  });

  const first = await insert({ project_id: 'proj_a', content_hash: null });
  assert.equal(first.ok, true, first.error);
  const second = await insert({ project_id: 'proj_a', content_hash: null });
  assert.equal(second.ok, true, 'two unmeasured hashes collided as the text "null"');

  // A real duplicate is still a real duplicate.
  await insert({ project_id: 'proj_a', content_hash: 'abc' });
  const dup = await insert({ project_id: 'proj_a', content_hash: 'abc' });
  assert.equal(dup.ok, false, 'the index stopped enforcing anything at all');
  assert.equal(dup.status, 409);
});

test('a NULL hash does not collide with the literal text "null" either', async () => {
  // The String()-comparison's other victim, and the reason the null check is
  // needed on BOTH sides of it: with the guard on one side only, a real hash
  // that happens to spell "null" collided with an unmeasured one. Contrived
  // content, but it is what makes each half of the guard falsifiable — with
  // only the two-NULLs case above, either half could be deleted and every test
  // still passed, which is the "check that cannot fail" this ticket keeps
  // finding.
  const schema = parseSchemaText(`
    create table if not exists public.things (
      id uuid primary key default gen_random_uuid(),
      project_id text not null,
      content_hash text
    );
    create unique index if not exists idx_things_hash on public.things (project_id, content_hash);
    alter table public.things enable row level security;
  `);
  const db = createFakeDb(schema);
  const insert = (hash) => db.sbQuery({
    method: 'POST', table: 'things', query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [{ project_id: 'proj_a', content_hash: hash }],
  });

  // Unmeasured first, then the text — the existing row is the null one.
  assert.equal((await insert(null)).ok, true);
  const textAfterNull = await insert('null');
  assert.equal(textAfterNull.ok, true, 'the text "null" collided with an unmeasured hash');

  // ...and the other way round, where the INCOMING row is the null one.
  const db2 = createFakeDb(parseSchemaText(`
    create table if not exists public.things (
      id uuid primary key default gen_random_uuid(),
      project_id text not null,
      content_hash text
    );
    create unique index if not exists idx_things_hash on public.things (project_id, content_hash);
    alter table public.things enable row level security;
  `));
  const insert2 = (hash) => db2.sbQuery({
    method: 'POST', table: 'things', query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [{ project_id: 'proj_a', content_hash: hash }],
  });
  assert.equal((await insert2('null')).ok, true);
  const nullAfterText = await insert2(null);
  assert.equal(nullAfterText.ok, true, 'an unmeasured hash collided with the text "null"');
});

// ── Round six: five wrong answers that arrived under a success ──────────────
// Each of these reproduces a defect review found live against local Postgres.
// They are written to FAIL if the matching fix is reverted — the point of this
// branch since round one is that a green run is evidence, not decoration.

test('a session accepts its own source when the id is typed in UPPERCASE', async () => {
  // Postgres compares `uuid` case-insensitively; JavaScript's `!==` does not.
  // A session id therefore comes back lowercase from a read while the caller's
  // copy keeps whatever casing they typed, and the ownership check compared
  // two spellings of the same id. Review reproduced it end to end: the row
  // existed, the source genuinely belonged to it, and updateSession answered
  // 400 "The programme audio source must belong to this session" — a refusal
  // that states something untrue.
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const source = await sources.createSource(
      { sessionId: session.id, layerRole: 'reference' }, SCOPE_A);
    assert.equal(source.ok, true, source.error);

    const shouted = session.id.toUpperCase();
    assert.notEqual(shouted, session.id, 'the fixture must actually change case');

    const res = await sessions.updateSession(
      shouted, { programAudioSourceId: source.data.id }, SCOPE_A);
    assert.equal(res.ok, true, res.error);
    assert.equal(res.status, 200);
  } finally { restore(); }
});

test('a source belonging to ANOTHER session is still refused', async () => {
  // The other half: the case fix must not turn the ownership check off. Both
  // halves are needed — with only the test above, deleting the comparison
  // entirely would pass.
  const { sessions, sources, restore } = withDb();
  try {
    const mine = await seedSession(sessions, SCOPE_A, 'mine');
    const theirs = await seedSession(sessions, SCOPE_A, 'theirs');
    const strayer = await sources.createSource(
      { sessionId: theirs.id, layerRole: 'reference' }, SCOPE_A);
    assert.equal(strayer.ok, true, strayer.error);

    const res = await sessions.updateSession(
      mine.id, { programAudioSourceId: strayer.data.id }, SCOPE_A);
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.match(res.error, /must belong to this session/);
  } finally { restore(); }
});

test('sameUuid reads casing and whitespace the way Postgres does', () => {
  const { sameUuid } = require('../../lib/videoSessionsStore.js');
  const id = uuid(7);
  assert.equal(sameUuid(id, id.toUpperCase()), true);
  assert.equal(sameUuid(` ${id}\n`, id), true, 'a pasted id with stray whitespace is the same id');
  assert.equal(sameUuid(id, uuid(8)), false);
  // Two blanks are not "the same uuid" — that would make an absent pointer
  // match an absent pointer and read as ownership.
  assert.equal(sameUuid('', ''), false);
  assert.equal(sameUuid(null, undefined), false);
});

test('the fake does not match a real NULL with col=eq.null', async () => {
  // `String(null)` is the text 'null'. This PR found and fixed exactly this
  // coercion in uniqueViolation and again in evaluateFilterNode; filterRows
  // was the third copy. In PostgREST `eq.null` matches nothing — `is.null` is
  // the operator that matches NULLs.
  const schema = parseSchemaText(`
    create table if not exists public.things (
      id uuid primary key default gen_random_uuid(),
      project_id text not null,
      note text
    );
    alter table public.things enable row level security;
  `);
  const db = createFakeDb(schema);
  const insert = (note) => db.sbQuery({
    method: 'POST', table: 'things', query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [{ project_id: 'proj_a', note }],
  });
  assert.equal((await insert(null)).ok, true);
  assert.equal((await insert('null')).ok, true);

  const eqNull = await db.sbQuery({ method: 'GET', table: 'things', query: 'note=eq.null&select=*' });
  assert.equal(eqNull.ok, true, eqNull.error);
  assert.equal(eqNull.data.length, 1, 'eq.null must match only the literal text "null"');
  assert.equal(eqNull.data[0].note, 'null');

  const isNull = await db.sbQuery({
    method: 'GET', table: 'things', query: 'or=(note.is.null)&select=*',
  });
  assert.equal(isNull.ok, true, isNull.error);
  assert.equal(isNull.data.length, 1, 'is.null is the operator that reaches the real NULL');
  assert.equal(isNull.data[0].note, null);
});

test('the fake refuses a filter on a column that does not exist', async () => {
  // A misspelled column read row[key] as undefined, matched nothing, and
  // answered 200 with []. Real PostgREST answers 400 — and "no rows" is
  // exactly the shape of the cross-project tests this fake holds up, so the
  // typo would have shipped green.
  const { db, restore } = withDb();
  try {
    const typo = await db.sbQuery({
      method: 'GET', table: 'video_sources', query: 'sesion_id=eq.' + uuid(3) + '&select=*',
    });
    assert.equal(typo.ok, false, 'a typo’d filter column must not answer 200 with []');
    assert.equal(typo.status, 400);
    assert.match(typo.error, /does not exist/);

    // ...and inside an or=, which parseFilterNode checked only for SHAPE.
    const inOr = await db.sbQuery({
      method: 'GET', table: 'video_sources', query: 'or=(sesion_id.eq.x)&select=*',
    });
    assert.equal(inOr.ok, false, 'the same hole one line over, in or=');
    assert.equal(inOr.status, 400);
    assert.match(inOr.error, /does not exist/);
  } finally { restore(); }
});

test('the fake refuses a filter value its column cannot hold', async () => {
  const { db, restore } = withDb();
  try {
    const bad = await db.sbQuery({
      method: 'GET', table: 'video_sources', query: 'id=eq.not-a-uuid&select=*',
    });
    assert.equal(bad.ok, false, 'Postgres raises rather than returning no rows');
    assert.equal(bad.status, 400);
    assert.match(bad.error, /invalid input syntax for type uuid/);

    // A well-formed uuid that is simply absent is still an ordinary empty
    // result — the check must refuse unreadable values, not absent ones.
    const absent = await db.sbQuery({
      method: 'GET', table: 'video_sources', query: `id=eq.${uuid(4242)}&select=*`,
    });
    assert.equal(absent.ok, true, absent.error);
    assert.equal(absent.data.length, 0);

    // And a text column still takes text that merely looks odd.
    const text = await db.sbQuery({
      method: 'GET', table: 'video_sources', query: 'codec=eq.not-a-uuid&select=*',
    });
    assert.equal(text.ok, true, text.error);
  } finally { restore(); }
});

test('the fake checks multi-word column types instead of throwing on them', () => {
  // `/^([a-z ]+?)(\s|$|\()/i` was non-greedy, so `double precision` parsed as
  // `double` and `character varying` as `character` — neither a TYPE_CHECKS
  // key, so both threw rather than being checked. Three entries in that table
  // were unreachable: they looked supported and were not. Today's SQL declares
  // none of them, which is what made this a trap for a later slice rather than
  // a live bug.
  const schema = parseSchemaText(`
    create table if not exists public.wide (
      id uuid primary key default gen_random_uuid(),
      ratio double precision,
      label character varying(40),
      seen timestamp with time zone
    );
    alter table public.wide enable row level security;
  `);
  const columns = schema.tables.get('wide').columns;
  assert.equal(columns.get('ratio').type, 'double precision');
  assert.equal(columns.get('label').type, 'character varying');
  assert.equal(columns.get('seen').type, 'timestamp with time zone');

  const db = createFakeDb(schema);
  const insert = (row) => db.sbQuery({
    method: 'POST', table: 'wide', query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [row],
  });

  return (async () => {
    assert.equal((await insert({ ratio: 1.5, label: 'ok', seen: '2026-08-26T00:00:00Z' })).ok, true);

    // Each of the three now actually CHECKS, which is the whole difference
    // between "supported" and "looks supported".
    const badRatio = await insert({ ratio: 'not a number' });
    assert.equal(badRatio.ok, false, 'double precision must reject non-numbers');
    assert.match(badRatio.error, /invalid input syntax for type double precision/);

    const badSeen = await insert({ seen: 'not a date' });
    assert.equal(badSeen.ok, false, 'timestamp with time zone must reject non-dates');
    assert.match(badSeen.error, /invalid input syntax for type timestamp with time zone/);
  })();
});

test('a type this fake cannot check still throws rather than being read past', () => {
  // The promise in this file's header, and the reason matchDeclaredType falls
  // back to the first word instead of guessing. `interval` must not be read as
  // the `int` its first three letters spell.
  assert.throws(
    () => parseSchemaText(`
      create table if not exists public.t (
        id uuid primary key default gen_random_uuid(),
        gap interval
      );
    `),
    /cannot check a value against/,
  );
});

// ── A falsy enum value coerced to the default under a 201 (86bbmpj9r) ───────
//
// Follow-up from the review pass on this ticket's parent (86bbjv681, PR #422).
// Not a blocker there, and the same family of failure that ticket spent six
// rounds closing: an input the caller did supply, replaced by a value they
// never asked for, reported as a success.
//
// The two create paths substituted their default with `||`, which reads
// `false` as "not supplied" and swaps the default in BEFORE the value is ever
// validated. Both update paths had always used `readField(...).present` and
// refused `false` correctly, so the same junk was a 400 on one path and a 201
// on the other — which is what makes this worth fixing rather than documenting.

test('a falsy layerRole is refused, not silently replaced with the default', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);

    // BEFORE: `normalizeLayerRole(suppliedRole.value || 'reference')` answered
    // ok/201 for both of these and stored 'reference'. Reproduced against the
    // fake and, on the ticket, against real Postgres with the row read back.
    for (const junk of [false, 0, '', null]) {
      const created = await sources.createSource(
        { sessionId: session.id, layerRole: junk }, SCOPE_A);
      assert.equal(created.ok, false,
        `layerRole: ${JSON.stringify(junk)} was accepted and stored `
        + `'${created.ok ? created.data.layerRole : ''}' — a value the caller never sent`);
      assert.equal(created.status, 400);
      assert.match(created.error, /layerRole must be one of/);
    }

    // The default itself must survive the fix: ABSENT is the only thing that
    // means "use the default", and it still does.
    const defaulted = await sources.createSource({ sessionId: session.id }, SCOPE_A);
    assert.equal(defaulted.ok, true, defaulted.error);
    assert.equal(defaulted.data.layerRole, 'reference');
  } finally {
    restore();
  }
});

test('a falsy state is refused on BOTH create paths, matching their updates', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);

    // The ticket named createSession; createSource had the same defect in the
    // same shape, found while reproducing it. `safeText(false, 40)` is '' and
    // `'' || 'new'` is 'new', so both stored 'new' under a 201.
    for (const junk of [false, 0, '', null]) {
      const source = await sources.createSource(
        { sessionId: session.id, state: junk }, SCOPE_A);
      assert.equal(source.ok, false, `createSource state: ${JSON.stringify(junk)} was accepted`);
      assert.equal(source.status, 400);

      const created = await sessions.createSession({ title: 't', state: junk }, SCOPE_A);
      assert.equal(created.ok, false, `createSession state: ${JSON.stringify(junk)} was accepted`);
      assert.equal(created.status, 400);
    }

    const defaulted = await sessions.createSession({ title: 't' }, SCOPE_A);
    assert.equal(defaulted.ok, true, defaulted.error);
    assert.equal(defaulted.data.state, 'new');
  } finally {
    restore();
  }
});

/**
 * The rule, stated as a rule rather than as four examples.
 *
 * `false` is the only value that is both falsy and not blank, so it is the one
 * that slipped through — every other junk value was already a 400 by accident
 * of `safeText` stringifying it. A test that only pinned `false` would go green
 * again the moment someone reinstated `|| 'default'` for a different field, so
 * what is asserted is that CREATE and UPDATE give the same verdict on the same
 * input. That is the property; the examples are how it is measured.
 */
test('create and update agree on every junk enum value, which is the actual rule', async () => {
  const { sessions, sources, restore } = withDb();
  try {
    const session = await seedSession(sessions);
    const seed = await sources.createSource(
      { sessionId: session.id, layerRole: 'subject' }, SCOPE_A);
    assert.equal(seed.ok, true, seed.error);

    for (const junk of [false, 0, '', 'bogus', {}]) {
      const created = await sources.createSource(
        { sessionId: session.id, layerRole: junk }, SCOPE_A);
      const patched = await sources.updateSource(seed.data.id, { layerRole: junk }, SCOPE_A);
      assert.equal(created.ok, patched.ok,
        `createSource and updateSource disagree about layerRole: ${JSON.stringify(junk)} `
        + `(create ok=${created.ok}, update ok=${patched.ok})`);
      assert.equal(created.status, patched.status);
    }
  } finally {
    restore();
  }
});

/**
 * The last of the four minor items on 86bbmpj9r.
 *
 * `isDuplicateHashError` OR'd three signals together, so the bare substring
 * `duplicate key` matched on its own — meaning ANY unique violation on this
 * table would be reported as "already in the catalog for this project (same
 * content hash)", a message about a column the collision never touched. Only
 * the primary key can reach it today (a gen_random_uuid collision), which is
 * why it was latent; slice 2/8 adds the second unique index that makes it live.
 */
test('a unique violation on a DIFFERENT index is not called a duplicate hash', () => {
  const { isDuplicateHashError, CONTENT_HASH_INDEX } = require('../../lib/videoSourcesStore.js');

  const other = {
    status: 409,
    error: 'duplicate key value violates unique constraint "video_sources_pkey" (23505)',
    raw: { code: '23505', constraint: 'video_sources_pkey' },
  };
  assert.equal(isDuplicateHashError(other), false,
    'a primary-key collision was reported as a duplicate content hash');

  // The one it IS still matches, by name, in the one place the name arrives:
  // the message.
  const inMessage = {
    status: 409,
    error: `duplicate key value violates unique constraint "${CONTENT_HASH_INDEX}"`,
  };
  assert.equal(isDuplicateHashError(inMessage), true);

  // ...and it matches on the WHOLE payload PostgREST actually sends, not just
  // on a hand-shortened version of it. Every field below was measured
  // 2026-09-13 by driving a real duplicate through createSource against local
  // Postgres and dumping what sbQuery returned: four keys, no `constraint`,
  // and `details` carrying the key COLUMNS rather than the index name.
  //
  // This case replaces one that asserted `raw: { constraint: CONTENT_HASH_INDEX }`
  // returned true. That shape does not exist — so the assertion passed through
  // a branch of isDuplicateHashError nothing could reach, and its comment
  // stated the fiction as fact, which would have made the next reader restore
  // dead code to keep this test green (review round 2).
  const fromPostgrest = {
    status: 409,
    error: `duplicate key value violates unique constraint "${CONTENT_HASH_INDEX}"`,
    raw: {
      code: '23505',
      details: 'Key (project_id, content_hash)=(proj_a, abc123) already exists.',
      hint: null,
      message: `duplicate key value violates unique constraint "${CONTENT_HASH_INDEX}"`,
    },
  };
  assert.equal(isDuplicateHashError(fromPostgrest), true,
    'the real PostgREST duplicate-hash payload was not recognised');
  assert.ok(!('constraint' in fromPostgrest.raw),
    'this fixture must stay the shape that was measured — PostgREST sends no constraint key');
  assert.equal(String(fromPostgrest.raw.details).includes(CONTENT_HASH_INDEX), false,
    'details carries the key columns, never the index name — measured 2026-09-13');

  // And the index this matcher names must be the one the SQL actually creates,
  // or every assertion above is pinned to a string the database never sends.
  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  assert.match(sql, new RegExp(`create unique index[^;]*${CONTENT_HASH_INDEX}`, 'i'));
});

/**
 * The fourth minor item on 86bbmpj9r, and the one nothing can reach through
 * the API.
 *
 * `createSession` read `readField(input, 'title').value` and
 * `readField(input, 'state').value` without checking `.ok`, unlike every other
 * call site in either store. It is safe ONLY because neither field has a
 * distinct snake_case spelling — `snakeCase('title')` is `'title'`, so
 * `readField` can never return its supplied-twice refusal for them, and there
 * is no input that makes this misbehave today. It becomes a live bug the
 * moment a field like `recordedAt` joins SESSION_CREATE_FIELDS and its 400 is
 * swallowed into an `undefined` value.
 *
 * So the property is asserted where it lives — in the source — rather than
 * with a test that cannot fail. A test that can only pass is the thing this
 * ticket's parent spent six rounds removing.
 */
test('every readField in the create paths has its .ok checked', () => {
  for (const [file, start, end] of [
    ['../../lib/videoSessionsStore.js', 'async function createSession', 'async function getSessionById'],
    ['../../lib/videoSourcesStore.js', 'async function createSource', 'async function getSourceById'],
  ]) {
    const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const from = src.indexOf(start);
    const to = src.indexOf(end);
    assert.ok(from >= 0 && to > from, `${file}: could not find ${start}`);
    // Comments in these functions quote the defect by name, so they are not the
    // subject; only executable lines are.
    const body = src.slice(from, to).split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join('\n');
    assert.ok(body.includes('readField('), `${file}: ${start} no longer reads any field`);
    assert.doesNotMatch(
      body,
      /readField\([^)]*\)\s*\.\s*(value|present)/,
      `${file}: ${start} reads a readField result inline, so its 400 is discarded`,
    );
  }
});

/**
 * And the same question for the DEFAULTS, which is the ticket's main fix.
 *
 * `suppliedX.value || 'default'` is the whole defect: it reads `false` as "not
 * supplied" and substitutes before validating. Pinned as a source property
 * because it can reappear on any field added later — where the behavioural
 * tests above would not be looking, and would still be green.
 */
test('no create path substitutes a default with || on a readField value', () => {
  for (const file of ['../../lib/videoSessionsStore.js', '../../lib/videoSourcesStore.js']) {
    const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const line of src.split('\n')) {
      // Comments explain the defect by name; only real code is the subject.
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      assert.doesNotMatch(
        line,
        /supplied\w*\.value\s*\|\|/,
        `${file}: a default is substituted by truthiness, so a falsy value is `
        + `silently replaced instead of validated: ${line.trim()}`,
      );
    }
  }
});
