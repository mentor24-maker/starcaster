'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Acquire > Youtube is scoped to a project (task SC-1184).
 *
 * The database changes from "a video is unique across everything" to "a video
 * is unique per project" when docs/SQL/acquire_youtube_project_scope.sql runs,
 * and the code ships before that. These tests stand a small fake database in
 * for Supabase and run the real stores against it in each state the database
 * can be in:
 *   - before:   no project columns at all (what production has today)
 *   - after:    project columns and the per-project unique index
 *   - half:     columns, but the per-project index is missing
 */

const supabasePath = require.resolve('../../lib/supabase.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/store.js',
  '../../lib/acquire/youtubeScopedUpsert.js',
  '../../lib/acquire/YoutubeVideosStore.js',
  '../../lib/acquire/YoutubeCommentsStore.js',
].map((p) => require.resolve(p));

const NO_TARGET = {
  ok: false,
  status: 400,
  error: 'there is no unique or exclusion constraint matching the ON CONFLICT specification',
  raw: { code: '42P10' },
};

function fakeDatabase(world) {
  // Read the flags on every call, so a test can run the SQL "under" a live process.
  const state = { videos: [], records: [], details: [], runs: [], conflictTargets: [] };
  const tables = { v: state.videos, d: state.details, c: state.runs, acquire_youtube_comment_records: state.records };

  async function sbQuery({ method = 'GET', table, query = '', body }) {
    const q = String(query);
    const rows = tables[table];
    if (!rows) return { ok: true, status: 200, data: [] };
    if (/select=project_id,owner_user_id/.test(q)) {
      return world.columns
        ? { ok: true, status: 200, data: [] }
        : { ok: false, status: 400, error: `column ${table}.project_id does not exist` };
    }
    if (method === 'POST') {
      const onConflict = (/on_conflict=([^&]+)/.exec(q) || [])[1] || '';
      state.conflictTargets.push(onConflict);
      const target = onConflict.split(',');
      // With the per-project index only (project_id, key) is a valid target;
      // without it only the old rule (key alone) is.
      const valid = world.composite ? target.length === 2 : target.length === 1;
      if (!valid) return NO_TARGET;
      const saved = [];
      for (const incoming of body) {
        if (!world.columns && 'project_id' in incoming) return { ok: false, status: 400, error: 'column project_id does not exist' };
        const existing = rows.find((row) => target.every((col) => row[col] === incoming[col]));
        if (existing) { Object.assign(existing, incoming); saved.push(existing); }
        else { const row = { ...incoming }; rows.push(row); saved.push(row); }
      }
      return { ok: true, status: 201, data: saved };
    }
    if (method === 'GET') {
      const project = (/project_id\.eq\.([^,)&]+)/.exec(decodeURIComponent(q)) || [])[1];
      const data = rows.filter((row) => !project || row.project_id === project);
      return { ok: true, status: 200, data };
    }
    return { ok: true, status: 200, data: [] };
  }

  return { state, sbQuery };
}

async function withDatabase(world, run) {
  const savedStrict = process.env.STRICT_PROJECT_SCOPE;
  process.env.STRICT_PROJECT_SCOPE = 'true';
  const real = require.cache[supabasePath];
  const db = fakeDatabase(world);
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({ acquireYoutubeVideos: 'v', acquireYoutubeDetails: 'd', acquireYoutubeComments: 'c' }),
      sbQuery: db.sbQuery,
    },
  };
  for (const p of MODULES) delete require.cache[p];
  try {
    await run({ db, videos: require('../../lib/acquire/YoutubeVideosStore.js'), comments: require('../../lib/acquire/YoutubeCommentsStore.js') });
  } finally {
    if (real) require.cache[supabasePath] = real; else delete require.cache[supabasePath];
    for (const p of MODULES) delete require.cache[p];
    if (savedStrict === undefined) delete process.env.STRICT_PROJECT_SCOPE; else process.env.STRICT_PROJECT_SCOPE = savedStrict;
  }
}

const run = (title) => ({
  run_id: `ytrun_${title}`,
  video_url: 'https://www.youtube.com/watch?v=abcdefghijk',
  video_id: 'abcdefghijk',
  title,
  channel_name: 'Chan',
  result_json: {},
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
});

const A = { projectId: 'proj_a', userId: 'u1' };
const B = { projectId: 'proj_b', userId: 'u2' };

test('after the SQL: a video saved in project A is not listed in project B', async () => {
  await withDatabase({ columns: true, composite: true }, async ({ videos, db }) => {
    assert.equal((await videos.upsertYoutubeVideoFromDetailRun(run('Only A'), A)).ok, true);
    const inA = await videos.listYoutubeVideos(50, A);
    const inB = await videos.listYoutubeVideos(50, B);
    assert.deepEqual(inA.data.map((v) => v.title), ['Only A']);
    assert.deepEqual(inB.data, []);
    assert.equal(db.state.videos[0].project_id, 'proj_a');
  });
});

test('after the SQL: the same video in both projects is two rows, and B leaves A alone', async () => {
  await withDatabase({ columns: true, composite: true }, async ({ videos, db }) => {
    await videos.upsertYoutubeVideoFromDetailRun(run('A title'), A);
    const before = JSON.stringify(db.state.videos[0]);
    await videos.upsertYoutubeVideoFromDetailRun(run('B title'), B);
    assert.equal(db.state.videos.length, 2);
    assert.equal(JSON.stringify(db.state.videos[0]), before, "A's row must not change when B saves the same video");
    assert.deepEqual((await videos.listYoutubeVideos(50, A)).data.map((v) => v.title), ['A title']);
    assert.deepEqual((await videos.listYoutubeVideos(50, B)).data.map((v) => v.title), ['B title']);
    assert.ok(db.state.conflictTargets.every((t) => t === 'project_id,video_record_id'));
  });
});

test('after the SQL: saving the same video again in one project updates it, not duplicates it', async () => {
  await withDatabase({ columns: true, composite: true }, async ({ videos, db }) => {
    await videos.upsertYoutubeVideoFromDetailRun(run('First'), A);
    await videos.upsertYoutubeVideoFromDetailRun(run('Second'), A);
    assert.equal(db.state.videos.length, 1);
  });
});

test('before the SQL: Acquire still lists and saves videos', async () => {
  await withDatabase({ columns: false, composite: false }, async ({ videos, db }) => {
    const saved = await videos.upsertYoutubeVideoFromDetailRun(run('Legacy'), A);
    assert.equal(saved.ok, true, saved.error);
    const listed = await videos.listYoutubeVideos(50, A);
    assert.equal(listed.ok, true, listed.error);
    assert.deepEqual(listed.data.map((v) => v.title), ['Legacy']);
    assert.equal('project_id' in db.state.videos[0], false);
    assert.deepEqual([...new Set(db.state.conflictTargets)], ['video_record_id']);
  });
});

test('half-way (columns, no per-project index): saving still works on the old rule', async () => {
  await withDatabase({ columns: true, composite: false }, async ({ videos, db }) => {
    const saved = await videos.upsertYoutubeVideoFromDetailRun(run('Half'), A);
    assert.equal(saved.ok, true, saved.error);
    assert.equal(db.state.videos.length, 1);
    assert.equal(db.state.videos[0].project_id, 'proj_a');
  });
});

test('a process that cached "no project columns" before the SQL ran recovers on its next save', async () => {
  const world = { columns: false, composite: false };
  await withDatabase(world, async ({ videos, db }) => {
    await videos.listYoutubeVideos(50, A); // this process now remembers: no project columns
    world.columns = true; world.composite = true; // the SQL runs underneath it
    const saved = await videos.upsertYoutubeVideoFromDetailRun(run('After'), A);
    assert.equal(saved.ok, true, saved.error);
    assert.equal(db.state.videos[0].project_id, 'proj_a');
  });
});

test('comment records: one per project, and the same comment can sit in two projects', async () => {
  await withDatabase({ columns: true, composite: true }, async ({ comments, db }) => {
    const comment = (text) => [{ id: 'cmt1', video_id: 'abcdefghijk', text }];
    assert.equal((await comments.assignCommentsToCampaign(comment('from A'), 'camp', A)).ok, true);
    assert.equal((await comments.assignCommentsToCampaign(comment('from B'), 'camp', B)).ok, true);
    assert.equal(db.state.records.length, 2);
    assert.equal(db.state.records.find((r) => r.project_id === 'proj_a').text, 'from A');
    const listed = await comments.listContactableComments('', A);
    assert.deepEqual(listed.data.map((r) => r.text), ['from A']);
  });
});

test('research list: a video title saved only by project A is not shown to project B', async () => {
  await withDatabase({ columns: true, composite: true }, async ({ comments, db }) => {
    db.state.details.push({ project_id: 'proj_a', video_id: 'abcdefghijk', video_url: 'u', title: 'A secret title', channel_name: 'x' });
    db.state.runs.push({
      project_id: 'proj_b', run_id: 'ytresearch_1', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
      request_json: { distilled_target_items: [{ video_id: 'abcdefghijk' }] }, result_json: {},
    });
    const listed = await comments.listResearchRuns(20, B);
    assert.equal(listed.ok, true);
    assert.equal(JSON.stringify(listed.data).includes('A secret title'), false);
    db.state.details[0].project_id = 'proj_b';
    const own = await comments.listResearchRuns(20, B);
    assert.equal(JSON.stringify(own.data).includes('A secret title'), true);
  });
});

test('a remembered "no project columns" expires, so a running process picks up the SQL by itself', async () => {
  const world = { columns: false, composite: false };
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  try {
    await withDatabase(world, async ({ videos, comments, db }) => {
      await videos.listYoutubeVideos(50, A); // remembers: no project columns
      world.columns = true; world.composite = true; // the SQL runs underneath it
      offset = 61 * 1000; // a minute later
      db.state.videos.push({ project_id: 'proj_a', video_record_id: 'a1', title: 'A row' }, { project_id: 'proj_b', video_record_id: 'b1', title: 'B only' });
      // The list is the first call after the SQL, so nothing else has refreshed the answer.
      const inA = await videos.listYoutubeVideos(50, A);
      assert.deepEqual(inA.data.map((v) => v.title), ['A row'], 'lists are filtered again once the answer expired');
      await videos.upsertYoutubeVideoFromDetailRun(run('Later'), A);
      assert.equal(db.state.videos.find((v) => v.title === 'Later').project_id, 'proj_a');
    });
  } finally {
    Date.now = realNow;
  }
});
