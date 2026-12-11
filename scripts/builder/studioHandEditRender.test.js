'use strict';

/**
 * Preview and Export of a hand-made edit (SC-975): the ffmpeg plan, the
 * request rows, the out-of-date rule and the Mini's job. The database stand-in
 * reads its schema from the real setup files; Drive and ffmpeg are fakes.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
const { listFingerprint, renderOutOfDate } = require('../../lib/handEditList.js');
const plan = require('../../workers/studio/handEditRender.js');

const SQL_DIR = path.join(__dirname, '..', '..', 'docs', 'SQL');
const SQL_TEXT = ['video_studio_setup.sql', 'video_hand_edits_setup.sql', 'video_hand_edit_renders_setup.sql']
  .map((file) => fs.readFileSync(path.join(SQL_DIR, file), 'utf8'))
  .join('\n');

const supabasePath = require.resolve('../../lib/supabase.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/videoSessionsStore.js',
  '../../lib/videoSourcesStore.js',
  '../../lib/videoHandEditsStore.js',
  '../../workers/studio/handEditRenderPass.js',
].map((p) => require.resolve(p));

const SCOPE = { projectId: 'proj_a', userId: 'user_1' };
const OWNER = 'studio-test';
const GB = 1024 ** 3;

const clip = (sourceId, inS, outS) => ({ type: 'clip', source_id: sourceId, in_s: inS, out_s: outS });

// ── The ffmpeg plan ─────────────────────────────────────────────────────────

const THREE = [
  { sourceId: 'b', inS: 30, outS: 34.5, path: '/o/b.mov', hasAudio: true },
  { sourceId: 'a', inS: 2, outS: 5, path: '/o/a.mov', hasAudio: false },
  { sourceId: 'b', inS: 1, outS: 3, path: '/o/b.mov', hasAudio: true },
];

test('the plan cuts each clip at its in and out points, in the saved order', () => {
  const args = plan.renderArgs({ kind: 'export', clips: THREE, scriptPath: '/s', outPath: '/out.mp4', fps: 30 });
  const inputs = args.flatMap((a, i) => (a === '-i' ? [[args[i - 3], args[i - 1], args[i + 1]]] : []));
  assert.deepEqual(inputs, [['30', '4.5', '/o/b.mov'], ['2', '3', '/o/a.mov'], ['1', '2', '/o/b.mov']]);
  const script = plan.filterScript({ clips: THREE, width: 1920, height: 1080, rate: '30' });
  assert.match(script, /\[v0\]\[a0\]\[v1\]\[a1\]\[v2\]\[a2\]concat=n=3:v=1:a=1/);
  assert.match(script, /aevalsrc=0[^\n]*d=3,[^\n]*\[a1\]/, 'a recording with no sound plays silent');
  assert.match(script, /atrim=duration=9\.5\[outa\]/);
});

test('an export has the finished video\'s settings, a preview is small and quick', () => {
  const of = (kind) => plan.renderArgs({ kind, clips: THREE, scriptPath: '/s', outPath: '/o', fps: 30 }).join(' ');
  for (const part of ['-c:v libx264', '-profile:v high', '-crf 18', '-pix_fmt yuv420p', '-c:a aac', '-b:a 384k', '-ar 48000', '+faststart']) {
    assert.ok(of('export').includes(part), part);
  }
  assert.ok(of('preview').includes('-preset veryfast -crf 30'));
  assert.deepEqual(plan.pictureSize({ width: 1920, height: 1080 }, 'preview'), { width: 854, height: 480 });
  assert.deepEqual(plan.pictureSize({ width: 1080, height: 1920 }, 'preview'), { width: 480, height: 854 });
  assert.deepEqual(plan.pictureSize({ width: 1920, height: 1080 }, 'export'), { width: 1920, height: 1080 });
});

test('a title card or a text overlay is refused, not silently left out', () => {
  assert.match(plan.clipsOf([clip('a', 0, 1), { type: 'title_card', text: 'x', seconds: 3 }]).why, /item 2 has a title card/);
  assert.match(plan.clipsOf([{ ...clip('a', 0, 1), overlays: [{ text: 'x' }] }]).why, /item 1 has a text overlay/);
});

test('out of date: the list changed since the render read it; key order does not count', () => {
  const items = [clip('a', 0, 5), clip('b', 1, 2)];
  const hash = listFingerprint(items);
  const reordered = items.map((c) => ({ out_s: c.out_s, in_s: c.in_s, source_id: c.source_id, type: c.type }));
  assert.equal(renderOutOfDate(hash, reordered), false);
  assert.equal(renderOutOfDate(hash, [items[1], items[0]]), true);
  assert.equal(renderOutOfDate(hash, [clip('a', 0, 6), items[1]]), true);
  assert.equal(renderOutOfDate('', items), false, 'not started yet');
});

// ── The request and the job ─────────────────────────────────────────────────

function withDb() {
  const db = createFakeDb(parseSchemaText(SQL_TEXT));
  const real = require.cache[supabasePath];
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({
        videoSessions: 'video_sessions', videoSources: 'video_sources',
        videoHandEdits: 'video_hand_edits', videoHandEditRenders: 'video_hand_edit_renders',
      }),
      sbQuery: (req) => (db.refuse && db.refuse(req)) || db.sbQuery(req),
    },
  };
  for (const p of MODULES) delete require.cache[p];
  const [, sessions, sources, store, pass] = MODULES.map((p) => require(p));
  const restore = () => {
    if (real) require.cache[supabasePath] = real;
    else delete require.cache[supabasePath];
    for (const p of MODULES) delete require.cache[p];
  };
  return { db, sessions, sources, store, pass, restore };
}

async function setup(t) {
  const ctx = withDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-render-'));
  const { openQueue } = require('../../workers/studio/queue.js');
  const queue = openQueue(path.join(dir, 'queue.sqlite'));
  t.after(() => { queue.close(); ctx.restore(); fs.rmSync(dir, { recursive: true, force: true }); });

  const files = {};
  const ids = [];
  for (const n of [1, 2]) {
    const session = await ctx.sessions.createSession({ title: 'A talk' }, SCOPE);
    const source = await ctx.sources.createSource({
      sessionId: session.data.id, durationS: 100, driveFileId: `drive-${n}`,
    }, SCOPE);
    assert.equal(source.ok, true, JSON.stringify(source));
    files[`drive-${n}`] = Buffer.alloc(1000 * n, n);
    ids.push(source.data.id);
  }
  const items = [clip(ids[1], 30, 34.5), clip(ids[0], 2, 5), clip(ids[1], 1, 3)];
  const made = await ctx.store.createHandEdit({ name: 'Courts', items }, SCOPE);
  const editId = made.data.id;

  const opened = [];
  const driveMedia = {
    getMetadata: async (id) => ({ ok: true, data: { size: String(files[id].length), md5Checksum: crypto.createHash('md5').update(files[id]).digest('hex') } }),
    openStream: async (id) => { opened.push(id); return { ok: true, status: 200, rangeHonoured: true, stream: Readable.from([files[id]]) }; },
  };
  const uploads = [];
  let quota = { limit: String(100 * GB), usage: '0' };
  const drive = {
    getAccessToken: async () => ({ ok: true, data: { accessToken: 'token' } }),
    storage: async () => ({ ok: true, data: { storageQuota: quota } }),
    findFolderByName: async (_t, _p, name) => ({ ok: true, data: { id: `folder:${name}` } }),
    createFolder: async () => { throw new Error('not expected'); },
    findFileByName: async () => ({ ok: true, data: null }),
    upload: async ({ folderId, fileName, filePath }) => {
      uploads.push({ folderId, fileName });
      return { ok: true, data: { id: `file-${uploads.length}`, size: String(fs.statSync(filePath).size) } };
    },
  };
  const alarms = [];
  const scripts = [];
  const state = { free: 50 * GB, refuse: '', lengthS: 9.5, quota: (q) => { quota = q; } };
  const ffmpeg = (args) => {
    if (args.includes('-version')) return { ok: true };
    scripts.push(args);
    if (state.refuse) return { ok: false, detail: state.refuse };
    fs.writeFileSync(args[args.length - 1], Buffer.alloc(2048, 1));
    return { ok: true };
  };
  const options = {
    queue, owner: OWNER, drive, driveMedia, ffmpeg,
    env: { STUDIO_PROJECT_ID: SCOPE.projectId, STUDIO_FINISHED_DIR: path.join(dir, 'finished') },
    probe: () => ({ ok: true, data: { streams: [{ codec_type: 'video', width: 1920, height: 1080, avg_frame_rate: '30/1' }, { codec_type: 'audio' }] } }),
    pictureDuration: () => state.lengthS,
    freeBytes: () => ({ ok: true, value: state.free }),
    alarm: (reason) => alarms.push(reason),
  };
  const watch = () => ctx.pass.watchHandEditRenders(options);
  const run = () => ctx.pass.runHandEditRender(options);
  const renders = async () => (await ctx.store.getRenders(editId, SCOPE)).data;
  return { ...ctx, queue, editId, ids, options, opened, uploads, alarms, scripts, state, watch, run, renders, dir };
}

const leftovers = (s) => {
  const work = path.join(s.dir, 'finished', '.work');
  return fs.existsSync(work) ? fs.readdirSync(work) : [];
};

test('a request is picked up, rendered in the saved order, uploaded and linked; the originals go', async (t) => {
  const s = await setup(t);
  assert.equal((await s.store.requestRender(s.editId, 'preview', SCOPE)).ok, true);
  assert.equal((await s.store.requestRender(s.editId, 'preview', SCOPE)).status, 409, 'not twice');
  assert.equal((await s.watch()).processed.length, 1);
  assert.equal((await s.watch()).processed.length, 0, 'one job per request');
  const report = await s.run();
  assert.equal(report.ready.length, 1, JSON.stringify(report));

  const { preview } = await s.renders();
  assert.deepEqual([preview.status, preview.link, preview.outOfDate], ['ready', 'https://drive.google.com/file/d/file-1/view', false]);
  assert.equal(s.uploads[0].folderId, 'folder:Edit previews');
  const args = s.scripts[0];
  assert.deepEqual(args.flatMap((a, i) => (a === '-ss' ? [args[i + 1]] : [])), ['30', '2', '1']);
  assert.equal(s.opened.length, 2, 'each recording once');
  assert.deepEqual(leftovers(s), []);
  const row = s.db.data.get('video_hand_edit_renders')[0];
  assert.deepEqual([row.project_id, row.owner_user_id], ['proj_a', 'user_1']);
  assert.equal(s.db.data.get('video_hand_edit_versions').length, 1, 'a render adds nothing to the history');

  await s.store.saveHandEdit(s.editId, { name: 'Courts', items: [clip(s.ids[0], 0, 9)] }, SCOPE);
  assert.equal((await s.renders()).preview.outOfDate, true);
});

test('an export goes to the Edits folder', async (t) => {
  const s = await setup(t);
  await s.store.requestRender(s.editId, 'export', SCOPE);
  await s.watch();
  await s.run();
  assert.equal((await s.renders()).export.status, 'ready');
  assert.equal(s.uploads[0].folderId, 'folder:Edits');
});

test('not enough disk or Drive room stops before downloading and says both numbers', async (t) => {
  const s = await setup(t);
  for (const [arrange, wording] of [
    [() => { s.state.free = 2 * GB; }, /not enough room on the Mac Mini: 2\.0 GB free, 5\.\d GB needed/],
    [() => { s.state.free = 50 * GB; s.state.quota({ limit: String(10 * GB), usage: String(9.5 * GB) }); }, /not enough room on mentor24's Drive: 0\.5 GB free, 1\.0 GB needed/],
  ]) {
    arrange();
    await s.store.requestRender(s.editId, 'export', SCOPE);
    await s.watch();
    await s.run();
    const failed = (await s.renders()).export;
    assert.equal(failed.status, 'failed');
    assert.match(failed.message, wording);
  }
  assert.deepEqual(s.opened, []);
});

test('a failed render shows its reason, posts once, is not retried, and leaves nothing behind', async (t) => {
  const s = await setup(t);
  s.state.refuse = 'Invalid data found';
  await s.store.requestRender(s.editId, 'preview', SCOPE);
  await s.watch();
  await s.run();
  const { preview } = await s.renders();
  assert.deepEqual([preview.status, preview.message], ['failed', 'ffmpeg could not render it: Invalid data found']);
  assert.equal(s.alarms.length, 1);
  assert.match(s.alarms[0], /"Courts" failed: ffmpeg could not render it/);
  assert.equal((await s.watch()).processed.length, 0);
  assert.equal(s.alarms.length, 1);
  assert.deepEqual(leftovers(s), []);
});

test('a video of the wrong length is not uploaded', async (t) => {
  const s = await setup(t);
  s.state.lengthS = 7;
  await s.store.requestRender(s.editId, 'preview', SCOPE);
  await s.watch();
  await s.run();
  assert.match((await s.renders()).preview.message, /wrong length.*the clips add up to 9\.5 s/);
  assert.equal(s.uploads.length, 0);
});

test('a database that stops answering puts the job back, with the reason on the edit', async (t) => {
  const s = await setup(t);
  await s.store.requestRender(s.editId, 'preview', SCOPE);
  await s.watch();
  s.db.refuse = (req) => (req.table === 'video_sources' ? Promise.resolve({ ok: false, status: 503, error: 'database stalled' }) : null);
  const report = await s.run();
  assert.equal(report.released.length, 1, JSON.stringify(report));
  const { preview } = await s.renders();
  assert.equal(preview.status, 'requested');
  assert.match(preview.message, /Waiting to try again: .*database stalled/);
  assert.equal(s.alarms.length, 0);
});

test('a job the queue gave up on is written as failed, not left rendering', async (t) => {
  const s = await setup(t);
  await s.store.requestRender(s.editId, 'preview', SCOPE);
  s.queue.block({ stage: 'hand_edit_render', subjectKind: 'video_hand_edit', subjectId: `${s.editId}:preview`, reason: 'the worker died' });
  await s.watch();
  const { preview } = await s.renders();
  assert.equal(preview.status, 'failed');
  assert.match(preview.message, /gave up on it: the worker died/);
  assert.equal(s.alarms.length, 1);
});
