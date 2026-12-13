'use strict';

/**
 * The HAND-EDIT YOUTUBE UPLOAD PASS — a ready Export of a hand-made edit goes
 * up to Dane of Earth as PRIVATE (SC-1000). The same rules as Reel Spinner's
 * Rough cuts upload (uploadPass.js, which this follows; the calls are
 * youtubeUpload.js); the differences are where the video comes from and what
 * the text is.
 *
 *   watchHandEditUploads  every minute: exports asked for (or left part-way) in
 *                         the catalog, one `hand_edit_upload` job each.
 *   handEditUploadJob     one job, for one edit's export:
 *                           1. the export row, the edit and the text are read
 *                              and checked first (Dane's title and description,
 *                              and the music credit its track needs, added by
 *                              code — a track the shelf does not know stops it);
 *                           2. the file is brought down from Drive (the local
 *                              copy was deleted once it was on Drive);
 *                           3. a fresh sign-in, and — before a NEW upload — a
 *                              check that it belongs to Dane of Earth;
 *                           4. the row moves to `uploading`;
 *                           5. a RESUMABLE upload, its address saved first;
 *                           6. the video is read back until it is there;
 *                           7. the row moves to `on_youtube` with the video's
 *                              id, and is read back;
 *                           8. ONLY THEN the downloaded copy is deleted.
 *
 * PRIVATE IS THE ONLY PRIVACY THIS FILE EVER SENDS. The Drive file is never
 * touched. A retry never uploads twice: the video id is on the disk the moment
 * YouTube names it.
 *
 * WHAT IS CHARGED TO THE ROW, AND WHAT IS NOT: the day's allowance used up, a
 * refused or wrong-channel sign-in, and the network or the database not
 * answering put the job back with nothing written on the row (the sign-in one
 * also tells the bus). YouTube refusing THIS video, the music not being on the
 * shelf, or the file being gone from Drive marks the row `failed` with a plain
 * reason; Dane can press Send again.
 */

const fs = require('node:fs');
const path = require('node:path');

const yt = require('./youtubeUpload.js');
const copy = require('./youtubeCopy.js');
const final = require('./finalRenderPass.js');
const upload = require('./uploadPass.js');
const { EXPECTED_CHANNEL } = require('../../lib/youtubeUploadAccess.js');
const { musicTrackOf } = require('../../lib/handEditList.js');
const handEditsStore = require('../../lib/videoHandEditsStore.js');

const STAGE_HAND_EDIT_UPLOAD = 'hand_edit_upload';
const STAGE_HAND_EDIT_UPLOAD_WATCH = 'hand_edit_upload.watch';
const SUBJECT_HAND_EDIT = 'video_hand_edit';
const WATCH_EVERY_MS = 60 * 1000;
const WATCH_LIMIT = 100;
const DOWNLOAD_LEASE_MS = 30 * 60 * 1000;
const READ_BACK_WAIT_MS = 5 * 1000;
const FAILED_PREFIX = 'Not sent to YouTube: ';
const IN_FLIGHT = ['requested', 'uploading'];
const NOTHING_MORE = 'Press Send to YouTube again to try again';

const text = (value) => String(value == null ? '' : value).trim();
const scopeFor = (options, env) => require('./ingest.js').scopeFor(options, env);
const subjectOf = (editId) => `${text(editId)}:youtube`;

function realCatalog() {
  return {
    getHandEdit: handEditsStore.getHandEdit,
    getRenders: handEditsStore.getRenders,
    listPendingYoutubeUploads: handEditsStore.listPendingYoutubeUploads,
    updateYoutube: handEditsStore.updateYoutube,
  };
}

const realShelf = () => require('../../lib/studioMusicShelf.js').loadShelf();

function readJson(file, io = fs) {
  try { return JSON.parse(io.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeJson(file, value, io = fs) {
  const part = `${file}.part`;
  io.writeFileSync(part, JSON.stringify(value, null, 2));
  io.renameSync(part, file);
}

function removeQuietly(file, io = fs) {
  try { io.rmSync(file, { force: true }); } catch { /* already gone */ }
}

/**
 * Where this export's copy and session note live. Both are named after the
 * DRIVE FILE, so a copy of an older export (Dane exported again since) is never
 * mistaken for the current one.
 */
function pathsFor(finishedDir, editId, driveFileId) {
  const dir = path.join(finishedDir, '.work', `hand-youtube-${text(editId)}`);
  const id = text(driveFileId).replace(/[^A-Za-z0-9_-]/g, '');
  return { dir, video: path.join(dir, `${id}.mp4`), session: path.join(dir, `${id}.upload.json`) };
}

function enqueueHandEditUpload(queue, { editId }) {
  const id = text(editId);
  if (!id) throw new Error('enqueueHandEditUpload needs an edit id');
  return queue.enqueue({ stage: STAGE_HAND_EDIT_UPLOAD, subjectKind: SUBJECT_HAND_EDIT, subjectId: subjectOf(id), payload: { editId: id } });
}

/** Every minute: the exports asked for, one job each. */
async function watchHandEditUploads({ queue, env = process.env, options = {}, catalog = realCatalog() } = {}) {
  const scope = scopeFor(options, env);
  if (!scope) return { ok: true, processed: [], skipped: [], notConfigured: 'STUDIO_PROJECT_ID is not set' };
  const asked = await catalog.listPendingYoutubeUploads(WATCH_LIMIT, scope);
  if (!asked.ok) return { ok: false, processed: [], skipped: [], error: `the exports waiting for YouTube could not be read: ${asked.error}` };
  if (asked.notSetUp) return { ok: true, processed: [], skipped: [], notConfigured: 'the YouTube columns are not in the database yet (docs/SQL/video_hand_edit_youtube_setup.sql)' };
  const processed = [];
  const skipped = [];
  for (const { editId } of asked.data) {
    const { job, created } = enqueueHandEditUpload(queue, { editId });
    if (created) processed.push({ editId, jobId: job.id });
    else skipped.push({ editId, why: `job ${job.id} is already waiting` });
  }
  return { ok: true, processed, skipped };
}

/**
 * What the video goes up with. Dane's title and description, then the music
 * credit its track needs — alone, because a hand-made edit has no end card.
 * `{ ok, metadata }` or `{ ok: false, why }`. Privacy is the literal 'private'.
 */
function handEditMetadata({ youtube, trackId, shelf }) {
  const title = copy.cutAtWord(youtube.title, copy.TITLE_MAX);
  if (!title) return { ok: false, why: 'it has no title, so there is nothing to put it up under' };
  const credit = copy.attributionFor(trackId, shelf);
  if (!credit.ok) return { ok: false, why: credit.reason };
  const description = copy.composeDescription(youtube.description, null, credit.attribution, { creditOnly: true });
  const tags = copy.cleanTags(Array.isArray(youtube.tags) ? youtube.tags : []);
  return {
    ok: true,
    metadata: {
      snippet: { title, description, tags, categoryId: upload.CATEGORY_ID },
      status: { privacyStatus: 'private', selfDeclaredMadeForKids: false },
    },
  };
}

/**
 * Send one export. The caller owns the claim. Every return says what happened
 * (`outcome`: uploaded | moved_on | failed | outage | waiting | lost).
 */
async function handEditUploadJob({
  queue,
  job,
  owner,
  catalog = realCatalog(),
  client = null,
  driveMedia = null,
  options = {},
  env = process.env,
  shelf = null,
  alarm = upload.realAlarm,
  clearAlarm = upload.realClearAlarm,
  freeBytes = (dir) => require('./ingest.js').freeBytesFor(dir),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  clock = Date.now,
  io = fs,
  chunkBytes = yt.CHUNK_BYTES,
}) {
  const payload = job && job.payload && typeof job.payload === 'object' ? job.payload : {};
  const editId = text(payload.editId);
  const base = { jobId: job.id, editId };
  const scope = scopeFor(options, env);
  const finishedDir = final.resolveFinishedDir(options, env);
  const youtube = client || yt.createYoutubeClient({ env });

  const completeIt = (outcome, reason, extra = {}) => {
    const completed = queue.complete(job.id, owner);
    return { ...base, ...extra, outcome, jobAction: completed ? 'completed' : 'none', reason };
  };
  const releaseIt = (reason, { holdMs = upload.RELEASE_HOLD_MS, outcome = 'outage', ...extra } = {}) => {
    const released = typeof queue.release === 'function' ? queue.release(job.id, owner, { reason, runAfterMs: holdMs }) : false;
    if (!released) queue.fail(job.id, owner, reason);
    return { ...base, ...extra, outcome, jobAction: released ? 'released' : 'failed', reason };
  };
  const lostIt = (reason) => ({ ...base, outcome: 'lost', jobAction: 'none', reason });
  const signInStopped = (why) => {
    const reason = `YouTube uploads from the editor are stopped: ${why}`;
    const told = alarm(reason, { env });
    return releaseIt(`${reason}. Tried again in an hour`, { holdMs: upload.AUTH_HOLD_MS, alarm: told && told.said });
  };
  const beat = (ms) => queue.heartbeat(job.id, owner, { leaseMs: ms }) !== false;
  // This video will not go up: said on the row, the job ends. `afterMarked` runs only once that write landed.
  const stopHere = async (why, { afterMarked = null } = {}) => {
    const reason = `${FAILED_PREFIX}${why}. ${NOTHING_MORE}`;
    const moved = await catalog.updateYoutube(editId, { status: 'failed', message: reason }, scope, { onlyFrom: IN_FLIGHT });
    // 404 = the row moved on (a newer Export reset it): nothing of ours to write, and nothing to keep.
    if (!moved.ok && moved.status === 404) return completeIt('moved_on', `the export of edit ${editId} moved on before it could be marked failed (${why})`);
    if (!moved.ok) return releaseIt(`${reason} (and the row could not be marked failed: ${moved.error})`);
    if (afterMarked) afterMarked();
    return completeIt('failed', reason);
  };
  let alarmCleared = false;
  const allClear = () => {
    if (alarmCleared) return;
    alarmCleared = true;
    clearAlarm();
  };

  if (!editId) return completeIt('failed', 'this upload job names no edit');
  if (!scope) return releaseIt('STUDIO_PROJECT_ID is not set, so the export cannot be read in its project. Fix: set STUDIO_PROJECT_ID', { holdMs: upload.AUTH_HOLD_MS });

  // ── 1. The export, the edit and the text ───────────────────────────────
  const read = await catalog.getRenders(editId, scope);
  if (!read.ok) {
    if (read.status === 404) return completeIt('moved_on', `edit ${editId} is not in the catalog any more`);
    return releaseIt(`the export of edit ${editId} could not be read: ${read.error}`);
  }
  const exported = read.data && read.data.export;
  if (!exported) return completeIt('moved_on', `edit ${editId} has no export`);
  const row = exported.youtube || {};
  if (row.status === 'on_youtube') return completeIt('moved_on', `edit ${editId} is already on YouTube (${text(row.videoId)})`);
  if (row.status !== 'requested' && row.status !== 'uploading') return completeIt('moved_on', `the export of edit ${editId} is not waiting for YouTube (${row.status || 'none'})`);
  if (exported.status !== 'ready' || !text(exported.driveFileId)) {
    return stopHere('the export is not a ready file on Drive any more, so there is nothing to send');
  }
  const driveFileId = text(exported.driveFileId);
  const paths = pathsFor(finishedDir, editId, driveFileId);
  const saved = readJson(paths.session, io) || {};
  let videoId = text(saved.videoId);

  let meta = null;
  if (!videoId) {
    // The music credit is read from the edit as it is NOW, so it must still be the edit this Export was made from.
    if (exported.outOfDate) return stopHere('the edit has changed since this Export was made, so its music credit may not match the video. Make a new Export first');
    const edit = await catalog.getHandEdit(editId, scope);
    if (!edit.ok) return edit.status === 404 ? completeIt('moved_on', `edit ${editId} is not in the catalog any more`) : releaseIt(`edit ${editId} could not be read: ${edit.error}`);
    let musicShelf = shelf;
    if (!musicShelf) {
      try { musicShelf = realShelf(); } catch (err) { return releaseIt(`the music shelf could not be read (${err.message}), so the music credit cannot be written`); }
    }
    meta = handEditMetadata({ youtube: row, trackId: musicTrackOf(edit.data.items), shelf: musicShelf });
    if (!meta.ok) return stopHere(`it cannot go up: ${meta.why}`);
  }

  // ── 2. The file, brought down from Drive ───────────────────────────────
  let bytes = 0;
  if (!videoId) {
    try {
      // A copy of an older export must not be mistaken for this one.
      for (const name of io.existsSync(paths.dir) ? io.readdirSync(paths.dir) : []) {
        if (!name.startsWith(path.basename(paths.video, '.mp4'))) removeQuietly(path.join(paths.dir, name), io);
      }
    } catch { /* leftovers cost disk only */ }
    try { bytes = io.statSync(paths.video).size; } catch { bytes = 0; }
    if (!(bytes > 0)) {
      const media = driveMedia || (driveMedia = require('./ingest.js').realDriveClient());
      const described = await media.getMetadata(driveFileId);
      if (!described.ok) {
        if (described.status === 404) return stopHere('the export is not on Drive any more');
        return releaseIt(`Drive could not describe the export: ${described.error}`);
      }
      const expected = Number(described.data && described.data.size) || 0;
      io.mkdirSync(paths.dir, { recursive: true });
      const free = freeBytes(paths.dir);
      if (!free || !free.ok) return releaseIt(`the free space on the Mac Mini could not be read: ${free && free.error}`);
      if (free.value < expected + 1024 ** 3) {
        return releaseIt(`not enough room on the Mac Mini to bring the export down (${expected} bytes needed, ${free.value} free); tried again later`, { holdMs: upload.AUTH_HOLD_MS });
      }
      if (!beat(DOWNLOAD_LEASE_MS)) return lostIt(`the lease on job ${job.id} was no longer this worker's`);
      const got = await final.fetchFromDrive({ driveMedia: media, driveFileId, dest: paths.video, io, onProgress: async () => beat(DOWNLOAD_LEASE_MS) });
      if (!got.ok) {
        if (got.leaseLost) return lostIt(got.why);
        if (got.gone) return stopHere(`the export could not be brought down from Drive (${got.why})`);
        if (got.machine) return releaseIt(got.why);
        return releaseIt(`the export did not download cleanly (${got.why}); tried again`);
      }
      bytes = got.bytes;
    }
  }
  base.bytes = bytes;

  // ── 3. A fresh sign-in, for the right channel ──────────────────────────
  const signedIn = await youtube.accessToken();
  if (!signedIn.ok) return signedIn.kind === 'auth' ? signInStopped(signedIn.why) : releaseIt(signedIn.why);
  const token = signedIn.token;
  let channelChecked = null;
  const checkChannel = async () => {
    if (channelChecked) return channelChecked;
    const mine = await youtube.channelTitles(token);
    if (!mine.ok) return mine;
    if (!mine.titles.includes(EXPECTED_CHANNEL)) {
      return {
        ok: false,
        kind: 'auth',
        why: `the upload sign-in belongs to ${mine.titles.length ? `"${mine.titles.join('", "')}"` : 'an account with no channel'}, not "${EXPECTED_CHANNEL}", so nothing was uploaded. ${yt.FIX_SIGN_IN}`,
      };
    }
    channelChecked = { ok: true };
    allClear();
    return channelChecked;
  };
  if (!videoId && !text(saved.sessionUrl)) {
    const mine = await checkChannel();
    if (!mine.ok) return mine.kind === 'auth' ? signInStopped(mine.why) : releaseIt(mine.why);
  }

  // ── 4. The row moves to uploading ──────────────────────────────────────
  if (row.status === 'requested') {
    const moved = await catalog.updateYoutube(editId, { status: 'uploading', message: '' }, scope, { onlyFrom: 'requested' });
    if (!moved.ok) {
      if (moved.status === 404) return completeIt('moved_on', `the export of edit ${editId} moved before it could start uploading`);
      return releaseIt(`the export of edit ${editId} could not be marked uploading: ${moved.error}`);
    }
  }

  // ── 5. The upload, resumable ───────────────────────────────────────────
  if (!videoId) {
    if (!beat(upload.PIECE_LEASE_MS)) return lostIt(`the lease on job ${job.id} was no longer this worker's`);
    const started = clock();
    const up = await yt.uploadResumable({
      client: youtube, token, file: paths.video, bytes, metadata: meta.metadata, io, chunkBytes,
      session: text(saved.sessionUrl) && Number(saved.bytes) === bytes ? saved : null,
      saveSession: ({ sessionUrl }) => writeJson(paths.session, { sessionUrl, bytes, startedAt: new Date(clock()).toISOString() }, io),
      onProgress: async () => beat(upload.PIECE_LEASE_MS),
      beforeNewSession: checkChannel,
    });
    Object.assign(base, { resumedFrom: up.resumedFrom, sentBytes: up.sentBytes, uploadMs: clock() - started });
    if (!up.ok) {
      if (up.leaseLost) return lostIt(up.why);
      if (up.kind === 'quota') {
        return releaseIt(`YouTube's daily upload allowance is used up (${up.why}). It resets at midnight Pacific (1 AM Mountain); `
          + 'this waits until then, no attempt counted', { holdMs: yt.msUntilQuotaReset(clock()), outcome: 'waiting' });
      }
      if (up.kind === 'auth') return signInStopped(up.why);
      if (up.kind === 'refused' && up.local) return stopHere(`the downloaded export could not be read whole (${up.why}), so YouTube was not sent it`, { afterMarked: () => removeQuietly(paths.video, io) });
      if (up.kind === 'refused') return stopHere(`YouTube refused it (${up.why})`, { afterMarked: () => removeQuietly(paths.session, io) });
      return releaseIt(`the upload stopped part-way (${up.why}); it carries on from where YouTube got to`);
    }
    videoId = text(up.video && up.video.id);
    // The id goes on the disk FIRST, so no later failure can lead to a second upload.
    writeJson(paths.session, { ...(readJson(paths.session, io) || {}), videoId, uploadedAt: new Date(clock()).toISOString() }, io);
  } else {
    base.uploadReused = true;
  }
  base.videoId = videoId;

  // ── 6. Read back from YouTube ──────────────────────────────────────────
  const confirmed = await upload.confirmVideo({ client: youtube, token, videoId, sleep, waitMs: READ_BACK_WAIT_MS });
  if (!confirmed.ok) {
    // The note's id is the rejected video's: it goes only AFTER the row reads failed, so a failed write never leads to a second upload.
    if (confirmed.kind === 'refused') return stopHere(`YouTube refused it after it arrived (${confirmed.why})`, { afterMarked: () => removeQuietly(paths.session, io) });
    if (confirmed.kind === 'auth') return signInStopped(confirmed.why);
    return releaseIt(`${confirmed.why}; the downloaded copy is kept until YouTube shows it`);
  }
  allClear();
  base.privacy = confirmed.privacy;
  if (confirmed.privacy !== 'private') base.warning = `it was uploaded as Private, but YouTube reads it back as "${confirmed.privacy}"`;

  // ── 7. The row moves to on_youtube, and is read back ───────────────────
  const done = await catalog.updateYoutube(editId, { status: 'on_youtube', videoId, message: '' }, scope, { onlyFrom: IN_FLIGHT });
  if (!done.ok && done.status === 404) {
    return completeIt('moved_on', `video ${videoId} is on YouTube, but the export of edit ${editId} was reset (a newer Export) before it could be marked; the copy is kept`);
  }
  if (!done.ok) return releaseIt(`video ${videoId} is on YouTube, but the export of edit ${editId} could not be marked on_youtube: ${done.error}. The copy is kept; the next try only does this write`);
  const back = await catalog.getRenders(editId, scope);
  if (!back.ok) return releaseIt(`the export was marked on_youtube, but reading it back failed: ${back.error}. The copy is kept`);
  const after = back.data && back.data.export && back.data.export.youtube;
  if (!after || after.status !== 'on_youtube' || text(after.videoId) !== videoId) {
    return releaseIt(`the export of edit ${editId} was marked on_youtube with video ${videoId} but read back as "${text(after && after.status)}" with video "${text(after && after.videoId)}". The copy is kept`);
  }

  // ── 8. Confirmed on YouTube and in the catalog: now the copy goes ──────
  // The Drive file is never touched.
  removeQuietly(paths.video, io);
  removeQuietly(paths.session, io);
  return completeIt('uploaded', `on YouTube as ${confirmed.privacy || 'private'}: video ${videoId}; the downloaded copy was deleted`);
}

/** Claim and send up to `max` jobs. The daemon calls it with `max: 1`. */
async function runHandEditUpload(options = {}) {
  const { queue, owner = `hand-edit-upload-${process.pid}`, max = 1 } = options;
  if (!queue) throw new Error('runHandEditUpload needs a queue (workers/studio/queue.js)');
  const report = { owner, uploaded: [], movedOn: [], failed: [], released: [], waiting: [], lost: [] };
  for (let n = 0; n < Math.max(1, Number(max) || 1); n += 1) {
    const job = queue.claim(owner, { stages: [STAGE_HAND_EDIT_UPLOAD] });
    if (!job) break;
    let result;
    try {
      result = await handEditUploadJob({ ...options, queue, job, owner, options });
    } catch (err) {
      const reason = `sending this export threw an error: ${err.message}. The downloaded copy is kept`;
      queue.fail(job.id, owner, reason);
      result = { jobId: job.id, editId: text(job.subjectId), outcome: 'failed', jobAction: 'failed', reason };
    }
    const bucket = {
      uploaded: report.uploaded, moved_on: report.movedOn, failed: report.failed,
      outage: report.released, waiting: report.waiting, lost: report.lost,
    }[result.outcome] || report.failed;
    bucket.push(result);
    if (result.outcome === 'outage' || result.outcome === 'waiting') break;
  }
  report.ok = !report.failed.length && !report.released.length;
  return report;
}

module.exports = {
  runHandEditUpload,
  handEditUploadJob,
  watchHandEditUploads,
  enqueueHandEditUpload,
  handEditMetadata,
  pathsFor,
  realCatalog,
  STAGE_HAND_EDIT_UPLOAD,
  STAGE_HAND_EDIT_UPLOAD_WATCH,
  WATCH_EVERY_MS,
  FAILED_PREFIX,
};
