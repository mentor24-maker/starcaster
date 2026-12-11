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
  { type: 'clip', sourceId: 'b', inS: 30, outS: 34.5, path: '/o/b.mov', hasAudio: true },
  { type: 'clip', sourceId: 'a', inS: 2, outS: 5, path: '/o/a.mov', hasAudio: false },
  { type: 'clip', sourceId: 'b', inS: 1, outS: 3, path: '/o/b.mov', hasAudio: true },
];

test('the plan cuts each clip at its in and out points, in the saved order', () => {
  const args = plan.renderArgs({ kind: 'export', parts: THREE, scriptPath: '/s', outPath: '/out.mp4', fps: 30 });
  const inputs = args.flatMap((a, i) => (a === '-i' ? [[args[i - 3], args[i - 1], args[i + 1]]] : []));
  assert.deepEqual(inputs, [['30', '4.5', '/o/b.mov'], ['2', '3', '/o/a.mov'], ['1', '2', '/o/b.mov']]);
  const script = plan.filterScript({ parts: THREE, width: 1920, height: 1080, rate: '30' });
  assert.match(script, /\[v0\]\[a0\]\[v1\]\[a1\]\[v2\]\[a2\]concat=n=3:v=1:a=1/);
  assert.match(script, /aevalsrc=0[^\n]*d=3,[^\n]*\[a1\]/, 'a recording with no sound plays silent');
  assert.match(script, /atrim=duration=9\.5\[outa\]/);
});

test('an export has the finished video\'s settings, a preview is small and quick', () => {
  const of = (kind) => plan.renderArgs({ kind, parts: THREE, scriptPath: '/s', outPath: '/o', fps: 30 }).join(' ');
  for (const part of ['-c:v libx264', '-profile:v high', '-crf 18', '-pix_fmt yuv420p', '-c:a aac', '-b:a 384k', '-ar 48000', '+faststart']) {
    assert.ok(of('export').includes(part), part);
  }
  assert.ok(of('preview').includes('-preset veryfast -crf 30'));
  assert.deepEqual(plan.pictureSize({ width: 1920, height: 1080 }, 'preview'), { width: 854, height: 480 });
  assert.deepEqual(plan.pictureSize({ width: 1080, height: 1920 }, 'preview'), { width: 480, height: 854 });
  assert.deepEqual(plan.pictureSize({ width: 1920, height: 1080 }, 'export'), { width: 1920, height: 1080 });
});

const WORDS = plan.partsOf([
  { type: 'title_card', text: 'Test intro', seconds: 3 },
  { ...clip('a', 10, 15), overlays: [{ text: 'Hello', start_s: 1, end_s: 2.5, position: 'top' }] },
  clip('b', 0, 2),
]).parts;

test('a title card is its own stretch, and text is laid over its own clip for its own time', () => {
  const parts = [
    { ...WORDS[0], picture: '/w/card.png' },
    { ...WORDS[1], path: '/o/a.mov', hasAudio: true, overlays: [{ ...WORDS[1].overlays[0], picture: '/w/hello.png' }] },
    { ...WORDS[2], path: '/o/b.mov', hasAudio: true },
  ];
  const args = plan.renderArgs({ kind: 'preview', parts, scriptPath: '/s', outPath: '/o', fps: 30, rate: '30/1' }).join(' ');
  assert.ok(args.includes('-loop 1 -framerate 30/1 -t 3 -i /w/card.png -ss 10 -t 5 -i /o/a.mov -ss 0 -t 2 -i /o/b.mov -i /w/hello.png'), args);
  const script = plan.filterScript({ parts, width: 854, height: 480, rate: '30/1' });
  assert.match(script, /\[0:v\][^\n]*trim=duration=3,setpts=PTS-STARTPTS\[v0\];/);
  assert.match(script, /aevalsrc=0[^\n]*d=3,[^\n]*\[a0\];/, 'a card is silent');
  assert.match(script, /\[3:v\]scale=854:480[^\n]*\[o3\];/);
  assert.match(script, /\[b1\]\[o3\]overlay=x=\(W-w\)\/2:y=0:enable='gte\(t,1\)\*lt\(t,2\.5\)',format=yuv420p\[v1\];/);
  assert.match(script, /concat=n=3:v=1:a=1/);
  assert.equal(plan.totalSeconds(parts), 10);
});

const SHELF = { tracks: [{ id: 'inspired', title: 'Calm One', artist: 'A', mood: 'calm', lengthS: 100, driveFileId: 'drive-music', fileName: 'inspired.mp3' }] };

test('music is mixed under the speech at the finished video\'s levels, looped and faded', () => {
  const parts = [
    { type: 'clip', sourceId: 'a', inS: 0, outS: 30, path: '/o/a.mov', hasAudio: true, overlays: [], broll: [] },
  ];
  const script = plan.filterScript({ parts, width: 1920, height: 1080, rate: '30', hasMusic: true });
  const finished = require('../../workers/studio/finalRender.js');
  assert.match(script, /\[joined\][^\n]*atrim=duration=30\[voice\];/);
  // music: brought to the voice's loudness, then 20 dB down, faded in over 2 s and out over the last 4 s
  assert.ok(script.includes(`[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=30,asetpts=PTS-STARTPTS,${finished.LOUDNESS}`), script);
  assert.match(script, /volume=0\.1,afade=t=in:st=0:d=2,afade=t=out:st=26:d=4\[music\];/);
  assert.match(script, /\[voice\]\[music\]amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[outa\]/);
  const args = plan.renderArgs({ kind: 'export', parts, scriptPath: '/s', outPath: '/o', fps: 30, musicPath: '/m/inspired.mp3' });
  assert.ok(args.join(' ').includes('-ss 0 -t 30 -i /o/a.mov -stream_loop -1 -i /m/inspired.mp3 -/filter_complex'), args.join(' '));
  assert.doesNotMatch(plan.filterScript({ parts, width: 1920, height: 1080, rate: '30' }), /amix|music/, 'no music, no mix');
});

test('b-roll replaces the picture for exactly its stretch; the clip\'s sound is not touched; text stays on top', () => {
  const parts = [
    {
      type: 'clip', sourceId: 'a', inS: 10, outS: 30, path: '/o/a.mov', hasAudio: true,
      overlays: [{ text: 'Hi', startS: 1, endS: 2, position: 'top', picture: '/w/hi.png' }],
      broll: [{ sourceId: 'p', inS: 40, startS: 4, endS: 9, path: '/o/p.mov' }],
    },
  ];
  const script = plan.filterScript({ parts, width: 1920, height: 1080, rate: '30', hasMusic: true });
  // inputs: 0 clip, 1 text picture, 2 b-roll, 3 music
  assert.match(script, /\[2:v\]scale=1920:1080[^\n]*trim=duration=5,setpts=PTS-STARTPTS\+4\/TB\[r2\];/);
  assert.match(script, /\[b0\]\[r2\]overlay=x=0:y=0:enable='gte\(t,4\)\*lt\(t,9\)',format=yuv420p\[b0_1\];/);
  assert.match(script, /\[b0_1\]\[o1\]overlay=[^\n]*\[v0\];/, 'the words go over the b-roll');
  assert.match(script, /\[0:a\]aresample=48000[^\n]*atrim=duration=20,asetpts=PTS-STARTPTS\[a0\];/, 'the clip\'s own sound carries on');
  assert.match(script, /\[3:a\]/, 'the music is the input after the b-roll');
  const args = plan.renderArgs({ kind: 'preview', parts, scriptPath: '/s', outPath: '/o', fps: 30, rate: '30', musicPath: '/m.mp3' }).join(' ');
  assert.ok(args.includes('-ss 10 -t 20 -i /o/a.mov -i /w/hi.png -ss 40 -t 5 -i /o/p.mov -stream_loop -1 -i /m.mp3'), args);
});

test('the list: music and b-roll are checked, and a stretch past its end is refused with a sentence saying which', () => {
  const { checkShape, checkHandEdit, sourceIdsOf, musicTrackOf } = require('../../lib/handEditList.js');
  const recordings = new Map([['a', { projectId: 'p', durationS: 100 }], ['b', { projectId: 'p', durationS: 50 }]]);
  const make = (broll, extra = []) => ({ name: 'E', items: [{ ...clip('a', 0, 20), broll }, ...extra] });
  const check = (edit) => checkHandEdit(edit, { projectId: 'p', recordings, shelf: SHELF });
  assert.equal(check(make([{ source_id: 'b', in_s: 10, start_s: 2, end_s: 6 }], [{ type: 'music', track_id: 'inspired' }])).ok, true);
  assert.deepEqual(sourceIdsOf(make([{ source_id: 'b', in_s: 0, start_s: 0, end_s: 1 }]).items), ['a', 'b']);
  assert.equal(musicTrackOf([{ type: 'music', track_id: 'inspired' }]), 'inspired');
  const past = check(make([{ source_id: 'b', in_s: 10, start_s: 15, end_s: 21 }]));
  assert.match(past.error, /b-roll 1: ends at 21 s, after the clip does \(it plays for 20 s\)/);
  const long = check(make([{ source_id: 'b', in_s: 48, start_s: 0, end_s: 5 }]));
  assert.match(long.error, /b-roll 1: it would play to 53 s of its recording, which is only 50 s long/);
  assert.match(check(make([{ source_id: 'nope', in_s: 0, start_s: 0, end_s: 1 }])).error, /b-roll 1: its recording does not exist/);
  assert.match(check(make([
    { source_id: 'b', in_s: 0, start_s: 0, end_s: 5 }, { source_id: 'b', in_s: 0, start_s: 4, end_s: 8 },
  ])).error, /b-roll 2: overlaps b-roll 1/);
  assert.match(check(make([], [{ type: 'music', track_id: 'gone' }])).error, /"gone" is not on the music shelf/);
  assert.match(checkShape(make([], [{ type: 'music', track_id: 'x' }, { type: 'music', track_id: 'y' }])).error, /second/);
  assert.match(checkShape({ name: 'E', items: [{ type: 'music', track_id: 'x' }] }).error, /at least one clip or title card/);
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

async function editWith(s, items) {
  const saved = await s.store.saveHandEdit(s.editId, { name: 'Courts', items }, SCOPE);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  await s.store.requestRender(s.editId, 'preview', SCOPE);
  await s.watch();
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
  assert.match((await s.renders()).preview.message, /wrong length.*the clips and cards add up to 9\.5 s/);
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

test('cards and text are drawn and handed to ffmpeg; the pictures go afterwards', async (t) => {
  const s = await setup(t);
  const drawn = [];
  s.options.drawPictures = async (drawings, dir) => {
    for (const [n, d] of drawings.entries()) {
      d.target.picture = path.join(dir, `words-${n + 1}.png`);
      drawn.push([d.where, d.seeThrough]);
    }
    return { ok: true };
  };
  await editWith(s, [
    { type: 'title_card', text: 'Test intro', seconds: 3 },
    { ...clip(s.ids[0], 0, 6.5), overlays: [{ text: 'Hello', start_s: 0, end_s: 2, position: 'bottom' }] },
  ]);
  const report = await s.run();
  assert.equal(report.ready.length, 1, JSON.stringify(report));
  assert.deepEqual(drawn, [['item 1 (title card)', false], ['item 2 (clip), text 1', true]]);
  assert.equal(s.scripts[0].filter((a) => /words-\d\.png$/.test(a)).length, 2);
  assert.deepEqual(leftovers(s), []);
});

test('an edit of title cards alone renders, with no recording to fetch', async (t) => {
  const s = await setup(t);
  s.state.lengthS = 4;
  s.options.drawPictures = async (drawings) => { drawings[0].target.picture = '/w/card.png'; return { ok: true }; };
  await editWith(s, [{ type: 'title_card', text: 'Only words', seconds: 4 }]);
  const report = await s.run();
  assert.equal(report.ready.length, 1, JSON.stringify(report));
  assert.deepEqual(s.opened, []);
});

test('words too long to fit fail the render with a sentence, before anything is downloaded', async (t) => {
  const s = await setup(t);
  const long = 'Wonderful '.repeat(45).trim();
  await editWith(s, [{ ...clip(s.ids[0], 0, 9.5), overlays: [{ text: long, start_s: 0, end_s: 2, position: 'top' }] }]);
  await s.run();
  const { preview } = await s.renders();
  assert.equal(preview.status, 'failed');
  assert.match(preview.message, /item 1 \(clip\), text 1: the words are too long to fit on screen \(449 characters\)/);
  assert.deepEqual(s.opened, []);
  assert.equal(s.uploads.length, 0);
});

test('an edit with music and b-roll fetches the track and the b-roll recording once, and mixes them', async (t) => {
  const s = await setup(t);
  s.options.shelf = SHELF;
  s.state.lengthS = 9;
  s.options.env.STUDIO_MUSIC_DIR = path.join(s.dir, 'music');
  const music = Buffer.alloc(500, 9);
  const getMetadata = s.options.driveMedia.getMetadata;
  const openStream = s.options.driveMedia.openStream;
  s.options.driveMedia.getMetadata = async (id) => (id === 'drive-music'
    ? { ok: true, data: { size: '500', md5Checksum: crypto.createHash('md5').update(music).digest('hex') } }
    : getMetadata(id));
  s.options.driveMedia.openStream = async (id, ...rest) => (id === 'drive-music'
    ? (s.opened.push(id), { ok: true, status: 200, rangeHonoured: true, stream: Readable.from([music]) })
    : openStream(id, ...rest));
  await editWith(s, [
    { ...clip(s.ids[0], 0, 9), broll: [{ source_id: s.ids[1], in_s: 5, start_s: 2, end_s: 6 }] },
    { type: 'music', track_id: 'inspired' },
  ]);
  const report = await s.run();
  assert.equal(report.ready.length, 1, JSON.stringify(report));
  const args = s.scripts[0].join(' ');
  assert.match(args, /-ss 5 -t 4 -i \S+original-\d\.mov -stream_loop -1 -i \S+inspired\.mp3/);
  assert.ok(s.opened.includes('drive-music') && s.opened.includes('drive-2'));
  assert.deepEqual(leftovers(s), []);
  assert.ok(fs.existsSync(path.join(s.dir, 'music', 'inspired.mp3')), 'the track is kept for the next edit');
});

test('music the shelf does not have fails the render with a sentence, before anything is downloaded', async (t) => {
  const s = await setup(t);
  s.options.shelf = { tracks: [{ ...SHELF.tracks[0], driveFileId: '' }] };
  await editWith(s, [clip(s.ids[0], 0, 9), { type: 'music', track_id: 'inspired' }]);
  await s.run();
  const { preview } = await s.renders();
  assert.equal(preview.status, 'failed');
  assert.match(preview.message, /music "inspired" is not on the music shelf with a Drive file/);
  assert.equal(s.opened.length, 0);
});

test('a music shelf that cannot be read fails the render with a sentence, not a throw', async (t) => {
  const s = await setup(t);
  s.options.shelf = null;
  s.options.loadShelf = () => { throw new Error('shelf file is unreadable'); };
  await editWith(s, [clip(s.ids[0], 0, 9), { type: 'music', track_id: 'inspired' }]);
  await s.run();
  const { preview } = await s.renders();
  assert.equal(preview.status, 'failed');
  assert.match(preview.message, /the music shelf could not be read \(shelf file is unreadable\)/);
  assert.equal(s.opened.length, 0);
});

test('the music is checked against the shelf the worker was given, not the committed one', async (t) => {
  const s = await setup(t);
  s.options.shelf = { tracks: [] };
  await editWith(s, [clip(s.ids[0], 0, 9), { type: 'music', track_id: 'inspired' }]);
  await s.run();
  const { preview } = await s.renders();
  assert.equal(preview.status, 'failed');
  assert.match(preview.message, /"inspired" is not on the music shelf$/);
  assert.equal(s.opened.length, 0);
});
