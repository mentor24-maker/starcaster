'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

/**
 * SC-1000 — a ready Export of a hand-made edit goes up to YouTube as Private.
 *
 * Real SQLite queue, the real YouTube client and its resumable loop, the real
 * Drive download (size + md5 checked). Faked: the catalog (in memory), Drive,
 * and YouTube (scripts/builder/fakeYoutube.js). Nothing touches the network.
 */

const { openQueue } = require('../../workers/studio/queue.js');
const pass = require('../../workers/studio/handEditUploadPass.js');
const upload = require('../../workers/studio/uploadPass.js');
const yt = require('../../workers/studio/youtubeUpload.js');
const daemon = require('../../workers/studio/daemon.js');
const { fakeYoutube } = require('./fakeYoutube.js');

const PROJECT = 'proj_studio';
const OWNER = 'hand-upload-test';
const EDIT = 'e2000000-0000-4000-8000-000000000001';
const DRIVE_FILE = 'drive-export-1';
const KB = 1024;
const CHUNK = 256 * KB;
const FILE_BYTES = 3 * CHUNK + 1000;
const SHELF = {
  tracks: [
    { id: 'calm-one', title: 'Calm One', attributionRequired: true, attribution: '"Calm One" Kevin MacLeod' },
    { id: 'free-one', title: 'Free One', attributionRequired: false, attribution: '' },
  ],
};

function bytesOf(seed) {
  const bytes = Buffer.alloc(FILE_BYTES);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i + seed) % 251;
  return bytes;
}

function setup(t, { track = 'calm-one', youtube: youtubePatch = {}, channel } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-hand-upload-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let at = Date.parse('2026-12-13T20:00:00Z');
  const queue = openQueue(path.join(dir, 'queue.sqlite'), { clock: () => at });
  t.after(() => queue.close());
  const finishedDir = path.join(dir, 'finished');
  fs.mkdirSync(finishedDir, { recursive: true });

  const files = { [DRIVE_FILE]: bytesOf(0) };
  const driveCalls = { opened: [], other: [] };
  const driveMedia = {
    getMetadata: async (id) => (files[id]
      ? { ok: true, data: { size: String(files[id].length), md5Checksum: crypto.createHash('md5').update(files[id]).digest('hex') } }
      : { ok: false, status: 404, error: 'gone' }),
    openStream: async (id) => { driveCalls.opened.push(id); return { ok: true, status: 200, rangeHonoured: true, stream: Readable.from([files[id]]) }; },
    // Any other call to Drive would be a write or a delete: it is recorded, and the test says none happened.
    delete: async (id) => { driveCalls.other.push(id); return { ok: true }; },
  };

  const exported = {
    editId: EDIT, kind: 'export', status: 'ready', driveFileId: DRIVE_FILE, outOfDate: false, message: '',
    youtube: {
      status: 'requested', title: 'Courts at dawn', description: 'A morning on the courts.', tags: ['tennis', 'tennis', 'dawn'],
      videoId: '', message: '', ...youtubePatch,
    },
  };
  const edit = { id: EDIT, items: [{ type: 'music', track_id: track }, { type: 'clip', source_id: 's', in_s: 0, out_s: 2 }] };
  const catalog = {
    exported, writes: [], refuseWriteTo: '',
    getHandEdit: async () => ({ ok: true, status: 200, data: edit }),
    getRenders: async () => ({ ok: true, status: 200, data: { preview: null, export: { ...exported, youtube: { ...exported.youtube } } }, youtubeColumns: true }),
    listPendingYoutubeUploads: async () => ({
      ok: true, status: 200,
      data: ['requested', 'uploading'].includes(exported.youtube.status) ? [{ editId: EDIT, kind: 'export' }] : [],
    }),
    updateYoutube: async (id, patch, _scope, { onlyFrom = null } = {}) => {
      catalog.writes.push(patch);
      if (catalog.refuseWriteTo === patch.status) return { ok: false, status: 503, error: 'the database did not answer' };
      if (onlyFrom && ![].concat(onlyFrom).includes(exported.youtube.status)) return { ok: false, status: 404, error: 'not found' };
      Object.assign(exported.youtube, patch);
      return { ok: true, status: 200, data: {} };
    },
  };

  const youtube = fakeYoutube({ channel });
  const env = { STUDIO_PROJECT_ID: PROJECT, YOUTUBE_UPLOAD_REFRESH_TOKEN: 'refresh', GOOGLE_DRIVE_CLIENT_ID: 'id', GOOGLE_DRIVE_CLIENT_SECRET: 'secret' };
  const alarms = [];
  const paths = () => pass.pathsFor(finishedDir, EDIT, exported.driveFileId);
  const run = async (extra = {}) => {
    pass.enqueueHandEditUpload(queue, { editId: EDIT });
    const claimed = queue.claim(OWNER, { stages: [pass.STAGE_HAND_EDIT_UPLOAD] });
    assert.ok(claimed, 'the job could be claimed');
    const result = await pass.handEditUploadJob({
      queue, job: claimed, owner: OWNER, catalog, env, driveMedia,
      client: yt.createYoutubeClient({ env, fetchImpl: youtube.fetch }),
      options: { finishedDir }, shelf: SHELF, chunkBytes: CHUNK,
      alarm: (reason) => { alarms.push(reason); return { said: 'posted' }; },
      clearAlarm: () => {},
      freeBytes: () => ({ ok: true, value: 100 * 1024 ** 3 }),
      sleep: async () => {}, clock: () => at,
      ...extra,
    });
    return { result, job: queue.listJobs({ stage: pass.STAGE_HAND_EDIT_UPLOAD }).find((j) => j.id === claimed.id) };
  };
  return { queue, catalog, exported, youtube, files, driveCalls, finishedDir, paths, run, alarms, advance: (ms) => { at += ms; } };
}

test('an export goes up as Private with Dane\'s text and the music credit alone; the copy goes only after YouTube confirms', async (t) => {
  const s = setup(t);
  const { result, job } = await s.run();
  assert.equal(result.outcome, 'uploaded', result.reason);
  assert.equal(job.state, 'done');
  assert.deepEqual(s.catalog.writes.map((w) => w.status), ['uploading', 'on_youtube']);
  assert.equal(s.exported.youtube.status, 'on_youtube');
  assert.equal(s.exported.youtube.videoId, 'vid1');
  assert.ok(s.youtube.received.equals(s.files[DRIVE_FILE]), 'YouTube got the Drive file, every byte in order');

  const meta = s.youtube.metadata;
  assert.equal(meta.status.privacyStatus, 'private');
  assert.equal(meta.snippet.title, 'Courts at dawn');
  assert.deepEqual(meta.snippet.tags, ['tennis', 'dawn']);
  assert.equal(meta.snippet.description, 'A morning on the courts.\n\nMusic:\n"Calm One" Kevin MacLeod');
  assert.doesNotMatch(meta.snippet.description, /https?:\/\//, 'no invitation or address line');

  assert.equal(fs.existsSync(s.paths().video), false, 'the downloaded copy is deleted after confirmation');
  assert.equal(fs.existsSync(s.paths().session), false);
  assert.deepEqual(s.driveCalls.other, [], 'the Drive file is never touched');
  assert.ok(s.files[DRIVE_FILE], 'the Drive file is still there');
});

test('a track that needs no credit ends the description with Dane\'s words only', async (t) => {
  const s = setup(t, { track: 'free-one' });
  const { result } = await s.run();
  assert.equal(result.outcome, 'uploaded', result.reason);
  assert.equal(s.youtube.metadata.snippet.description, 'A morning on the courts.');
});

test('Private is the only privacy the pass can send', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../workers/studio/handEditUploadPass.js'), 'utf8');
  const sent = [...src.matchAll(/privacyStatus:\s*([^,}\s]+)/g)].map((m) => m[1]);
  assert.deepEqual(sent, ["'private'"]);
  assert.doesNotMatch(src, /\b(public|unlisted)\b\s*['"`]/);
  const made = pass.handEditMetadata({ youtube: { title: 'T', description: 'D', tags: [], privacy: 'public' }, trackId: '', shelf: SHELF });
  assert.equal(made.metadata.status.privacyStatus, 'private');
});

test('a track the music shelf does not know stops the upload with a reason, and YouTube is not asked', async (t) => {
  const s = setup(t, { track: 'mystery' });
  const { result } = await s.run();
  assert.equal(result.outcome, 'failed');
  assert.equal(s.exported.youtube.status, 'failed');
  assert.match(s.exported.youtube.message, /^Not sent to YouTube: .*"mystery".*not on the music shelf/);
  assert.equal(s.youtube.starts, 0);
  assert.equal(s.youtube.channelReads, 0);
  assert.equal(s.driveCalls.opened.length, 0, 'nothing was even downloaded');
});

test('a title that is empty is refused at the job too, and the row says why', async (t) => {
  const s = setup(t, { youtube: { title: '   ' } });
  const { result } = await s.run();
  assert.equal(result.outcome, 'failed');
  assert.match(s.exported.youtube.message, /no title/);
  assert.equal(s.youtube.starts, 0);
});

test('a sign-in for another channel uploads nothing, tells the bus, and keeps the request', async (t) => {
  const s = setup(t, { channel: 'Somebody Else' });
  const { result, job } = await s.run();
  assert.equal(result.outcome, 'outage', result.reason);
  assert.equal(s.youtube.starts, 0, 'no upload session was opened');
  assert.equal(job.attempts, 0, 'no attempt spent');
  assert.equal(s.alarms.length, 1);
  assert.match(s.alarms[0], /Dane of Earth/);
  assert.equal(s.exported.youtube.status, 'requested', 'the request stays, to be tried again');
});

test('a resumed upload carries on from the byte YouTube has; a dropped line is not charged to the row', async (t) => {
  const s = setup(t);
  s.youtube.keepShort = 1000;
  s.youtube.dropAfterPieces = 2;
  const first = await s.run();
  assert.equal(first.result.outcome, 'outage', first.result.reason);
  assert.equal(first.job.attempts, 0);
  assert.equal(s.exported.youtube.status, 'uploading');
  assert.ok(fs.existsSync(s.paths().video), 'the copy is kept');
  const have = 2 * (CHUNK - 1000);

  s.youtube.dropAfterPieces = Infinity;
  s.youtube.keepShort = 0;
  s.advance(upload.RELEASE_HOLD_MS + 1);
  const second = await s.run();
  assert.equal(second.result.outcome, 'uploaded', second.result.reason);
  assert.equal(second.result.resumedFrom, have);
  assert.equal(s.youtube.starts, 1, 'one upload session');
  assert.equal(s.driveCalls.opened.length, 1, 'the file was downloaded once, not again');
  assert.ok(s.youtube.received.equals(s.files[DRIVE_FILE]));
});

test('an unconfirmed upload keeps the copy and the retry never uploads a second one', async (t) => {
  const s = setup(t);
  s.youtube.videoReadMisses = 100;
  const first = await s.run();
  assert.equal(first.result.outcome, 'outage', first.result.reason);
  assert.ok(fs.existsSync(s.paths().video), 'kept until YouTube shows the video');
  assert.equal(JSON.parse(fs.readFileSync(s.paths().session, 'utf8')).videoId, 'vid1');

  s.youtube.videoReadMisses = 0;
  s.advance(upload.RELEASE_HOLD_MS + 1);
  const second = await s.run();
  assert.equal(second.result.outcome, 'uploaded', second.result.reason);
  assert.equal(second.result.uploadReused, true);
  assert.equal(s.youtube.starts, 1, 'uploaded once');
  assert.equal(fs.existsSync(s.paths().video), false);
});

test('a database write that fails after the upload keeps the copy; the retry only does the write', async (t) => {
  const s = setup(t);
  s.catalog.refuseWriteTo = 'on_youtube';
  const first = await s.run();
  assert.equal(first.result.outcome, 'outage');
  assert.ok(fs.existsSync(s.paths().video));
  s.catalog.refuseWriteTo = '';
  s.advance(upload.RELEASE_HOLD_MS + 1);
  const second = await s.run();
  assert.equal(second.result.outcome, 'uploaded', second.result.reason);
  assert.equal(s.youtube.starts, 1);
  assert.equal(s.exported.youtube.videoId, 'vid1');
  assert.equal(fs.existsSync(s.paths().video), false);
});

test('a refused upload marks the row failed with YouTube\'s reason, keeps the copy, and never touches Drive', async (t) => {
  const s = setup(t);
  s.youtube.refuseInsert = 'The request metadata specifies an invalid video title.';
  const { result } = await s.run();
  assert.equal(result.outcome, 'failed');
  assert.equal(s.exported.youtube.status, 'failed');
  assert.match(s.exported.youtube.message, /invalid video title/);
  assert.match(s.exported.youtube.message, /Press Send to YouTube again/);
  assert.ok(fs.existsSync(s.paths().video), 'never deleted before YouTube confirms it');
  assert.deepEqual(s.driveCalls.other, []);
});

test('a quota refusal waits until the allowance resets, spending no attempt', async (t) => {
  const s = setup(t);
  s.youtube.quota = true;
  const { result, job } = await s.run();
  assert.equal(result.outcome, 'waiting', result.reason);
  assert.equal(job.state, 'pending');
  assert.equal(job.attempts, 0);
  assert.equal(s.exported.youtube.status, 'uploading');
  assert.equal(s.alarms.length, 0);
});

test('an export that has gone from Drive fails the row with that reason', async (t) => {
  const s = setup(t);
  delete s.files[DRIVE_FILE];
  const { result } = await s.run();
  assert.equal(result.outcome, 'failed');
  assert.match(s.exported.youtube.message, /not on Drive any more/);
  assert.equal(s.youtube.starts, 0);
});

test('a copy left from an OLDER export is never uploaded: the current Drive file is fetched', async (t) => {
  const s = setup(t);
  const stale = pass.pathsFor(s.finishedDir, EDIT, 'drive-export-OLD');
  fs.mkdirSync(stale.dir, { recursive: true });
  fs.writeFileSync(stale.video, Buffer.from('an older export'));
  const { result } = await s.run();
  assert.equal(result.outcome, 'uploaded', result.reason);
  assert.ok(s.youtube.received.equals(s.files[DRIVE_FILE]), 'what went up is the current export');
  assert.equal(fs.existsSync(stale.video), false, 'the old copy was cleared away');
});

test('a row that is no longer waiting is left alone', async (t) => {
  const s = setup(t, { youtube: { status: 'on_youtube', videoId: 'vidX' } });
  const { result } = await s.run();
  assert.equal(result.outcome, 'moved_on');
  assert.equal(s.youtube.starts, 0);
});

test('the watcher queues each waiting export once', async (t) => {
  const s = setup(t);
  const env = { STUDIO_PROJECT_ID: PROJECT };
  const first = await pass.watchHandEditUploads({ queue: s.queue, env, catalog: s.catalog });
  assert.equal(first.processed.length, 1);
  const again = await pass.watchHandEditUploads({ queue: s.queue, env, catalog: s.catalog });
  assert.equal(again.processed.length, 0);
  assert.equal(again.skipped.length, 1);
});

test('an Export whose edit changed after Send is not uploaded: its music credit could name the wrong track', async (t) => {
  const s = setup(t);
  s.exported.outOfDate = true;
  const { result } = await s.run();
  assert.equal(result.outcome, 'failed');
  assert.equal(s.exported.youtube.status, 'failed');
  assert.match(s.exported.youtube.message, /edit has changed since this Export was made/);
  assert.equal(s.youtube.starts, 0, 'YouTube was not asked');
  assert.equal(s.youtube.channelReads, 0);
  assert.equal(s.driveCalls.opened.length, 0, 'nothing was downloaded');
});

test('the watcher says OFF, not "0 queued", while the YouTube columns are not in the database', async (t) => {
  const s = setup(t);
  s.catalog.listPendingYoutubeUploads = async () => ({ ok: true, status: 200, data: [], notSetUp: true });
  const r = await pass.watchHandEditUploads({ queue: s.queue, env: { STUDIO_PROJECT_ID: PROJECT }, catalog: s.catalog });
  assert.match(r.notConfigured, /video_hand_edit_youtube_setup\.sql/);
});

test('a late pass cannot write failed or on_youtube onto a row a newer Export reset', async (t) => {
  const s = setup(t, { youtube: { title: '   ' } });
  const original = s.catalog.updateYoutube;
  // The row is reset to none between the read and the write.
  s.catalog.updateYoutube = async (...args) => { s.exported.youtube.status = 'none'; return original(...args); };
  const { result } = await s.run();
  assert.equal(result.outcome, 'moved_on');
  assert.equal(s.exported.youtube.status, 'none', 'the newer row was not overwritten');
});

test('a refused upload deletes the session note, so a later Send does not resume the old title', async (t) => {
  const s = setup(t);
  s.youtube.refuseInsert = 'The request metadata specifies an invalid video title.';
  await s.run();
  assert.equal(fs.existsSync(s.paths().session), false);
});

test('the daemon runs the stage and its watcher, and says what the watch did', () => {
  assert.equal(typeof daemon.STAGE_RUNNERS[pass.STAGE_HAND_EDIT_UPLOAD].run, 'function');
  assert.equal(daemon.WATCHERS[pass.STAGE_HAND_EDIT_UPLOAD_WATCH].everyMs, pass.WATCH_EVERY_MS);
  const line = daemon.formatWatch({ stage: pass.STAGE_HAND_EDIT_UPLOAD_WATCH, label: 'hand-edit YouTube watch', result: { ok: true, processed: [1], skipped: [] } });
  assert.match(line, /1 export\(s\) queued for YouTube/);
});
