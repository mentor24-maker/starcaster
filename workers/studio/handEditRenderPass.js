'use strict';

/**
 * The HAND-EDIT RENDER PASS — Preview and Export from the video editor, made on
 * the Mini (SC-975). What the command says is handEditRender.js.
 *
 *   watchHandEditRenders  every minute: the renders asked for in the catalog
 *                         (the website cannot reach this queue), one
 *                         `hand_edit_render` job each.
 *   handEditRenderJob     checks the edit's list, checks room on this disk and
 *                         on Drive BEFORE downloading, brings each recording's
 *                         original from Drive (checked by md5), renders, uploads
 *                         to `Studio › Edit previews` or `Studio › Edits`, and
 *                         writes the link. Everything downloaded or made is
 *                         deleted afterwards.
 *
 * A render only READS the edit. Where it has got to is its own row
 * (video_hand_edit_renders).
 *
 * A FAILED render is written on the row with its reason, posted to the bus, and
 * the job ends: Dane presses the button again, nothing retries by itself. Only
 * the database or Drive not answering puts the job back to try again, with the
 * reason on the row meanwhile.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const plan = require('./handEditRender.js');
const cards = require('./cards.js');
const finished = require('./finalRender.js');
const final = require('./finalRenderPass.js');
const rough = require('./roughCutPass.js');
const { runFfmpeg, encodeTimeoutMs, FAILURES } = require('./proxy.js');
const { checkHandEdit, sourceIdsOf, musicTrackOf, backdropIdsOf, listFingerprint } = require('../../lib/handEditList.js');
const handEditsStore = require('../../lib/videoHandEditsStore.js');
const videoSourcesStore = require('../../lib/videoSourcesStore.js');

const STAGE_HAND_EDIT_RENDER = 'hand_edit_render';
const STAGE_HAND_EDIT_RENDER_WATCH = 'hand_edit_render.watch';
const SUBJECT_HAND_EDIT = 'video_hand_edit';
const WATCH_EVERY_MS = 60 * 1000;
const WATCH_LIMIT = 100;
const FOLDERS = {
  preview: { folderName: 'Edit previews', cacheKey: 'edit-previews-folder-id' },
  export: { folderName: 'Edits', cacheKey: 'edits-folder-id' },
};
/** Never fill mentor24's Drive to the last byte: other steps upload into it too. */
const DRIVE_MARGIN_BYTES = 1024 * 1024 * 1024;
const RELEASE_HOLD_MS = 15 * 60 * 1000;
const LEASE_MARGIN_MS = 10 * 60 * 1000;
const DOWNLOAD_FLOOR_MS = 30 * 60 * 1000;
const SLOWEST_BYTES_PER_MS = 256;
const EXPORT_TIMEOUT_FACTOR = 3;
/** A music track is a few megabytes; room for the longest on the shelf (finalRenderPass.js). */
const MUSIC_ESTIMATE_BYTES = 30 * 1024 * 1024;
const REPO_ROOT = path.join(__dirname, '..', '..');
const ALARM_JOB = 'hand-edit-render';

const text = (value) => String(value == null ? '' : value).trim();
/** Sizes under 100 MB in MB: a short preview would otherwise read "0.0 GB". */
const gb = (bytes) => (Number(bytes) < 0.1 * (1024 ** 3)
  ? `${Math.max(1, Math.round(Number(bytes) / (1024 ** 2)))} MB`
  : `${(Number(bytes) / (1024 ** 3)).toFixed(1)} GB`);
const scopeFor = (options, env) => require('./ingest.js').scopeFor(options, env);

function realCatalog() {
  return {
    getHandEdit: handEditsStore.getHandEdit,
    getRenders: handEditsStore.getRenders,
    listPendingRenders: handEditsStore.listPendingRenders,
    updateRender: handEditsStore.updateRender,
    getSourceById: videoSourcesStore.getSourceById,
  };
}

function realShelf() {
  return require('../../lib/studioMusicShelf.js').loadShelf();
}

function realBackdrops() {
  return require('../../lib/studioBackdropShelf.js').loadShelf();
}

function realDrive() {
  const googleDrive = require('../../lib/googleDrive.js');
  return { ...rough.realDrive(), storage: (token) => googleDrive.getDriveStorage(token) };
}

/** One bus post per failed render: the throttle stamp is cleared first, because each press of the button is news. */
function realAlarm(reason, { run = spawnSync, env = process.env } = {}) {
  try {
    const { heartbeatDir } = require('../../lib/nodeHeartbeat.js');
    fs.rmSync(path.join(heartbeatDir(), `failed-${ALARM_JOB}.stamp`), { force: true });
  } catch { /* a stamp that stays costs one post inside its window */ }
  const res = run(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'report_job_failure.mjs'),
    '--job', ALARM_JOB, '--status', 'failed', '--reason', reason,
  ], { env, encoding: 'utf8', timeout: 60 * 1000 });
  return { said: text(res && (res.stderr || res.stdout)) };
}

/**
 * Lay out every card and overlay, before anything is downloaded, so words that
 * do not fit are refused at once. `{ ok, drawings }` or `{ ok: false, why }`;
 * each drawing names the part or overlay its picture belongs to.
 */
function layoutPictures(parts) {
  const drawings = [];
  for (const [i, part] of parts.entries()) {
    if (part.type === 'card') {
      const card = cards.handCard(part.text);
      if (!card.ok) return { ok: false, why: `item ${i + 1} (title card): ${card.reason}` };
      drawings.push({ target: part, html: card.html, seeThrough: false, where: `item ${i + 1} (title card)` });
    }
    for (const [j, overlay] of (part.overlays || []).entries()) {
      const where = `item ${i + 1} (clip), text ${j + 1}`;
      const card = cards.overlayCard(overlay.text, overlay.position);
      if (!card.ok) return { ok: false, why: `${where}: ${card.reason}` };
      drawings.push({ target: overlay, html: card.html, seeThrough: true, where });
    }
  }
  return { ok: true, drawings };
}

/** Draw each laid-out picture into `dir` and set it as its target's `picture`. */
async function realDrawPictures(drawings, dir) {
  const browser = await cards.openBrowser();
  try {
    for (const [n, drawing] of drawings.entries()) {
      const outFile = path.join(dir, `words-${n + 1}.png`);
      const drawn = await cards.renderCard({ html: drawing.html, outFile, browser, seeThrough: drawing.seeThrough });
      if (!drawn.ok) return { ok: false, why: `${drawing.where}: ${drawn.reason}` };
      drawing.target.picture = outFile;
    }
    return { ok: true };
  } finally {
    await browser.close();
  }
}

const subjectOf = (editId, kind) => `${editId}:${kind}`;

function enqueueHandEditRender(queue, { editId, kind }) {
  return queue.enqueue({
    stage: STAGE_HAND_EDIT_RENDER,
    subjectKind: SUBJECT_HAND_EDIT,
    subjectId: subjectOf(editId, kind),
    payload: { editId, kind },
  });
}

/**
 * The watcher. A request whose job the queue gave up on (the worker died under
 * it every time) is written as failed, so the screen does not say "rendering"
 * for ever.
 */
async function watchHandEditRenders({ queue, env = process.env, options = {}, catalog = realCatalog(), alarm = realAlarm } = {}) {
  const scope = scopeFor(options, env);
  if (!scope) return { ok: true, processed: [], skipped: [], notConfigured: 'STUDIO_PROJECT_ID is not set' };
  const asked = await catalog.listPendingRenders(WATCH_LIMIT, scope);
  if (!asked.ok) return { ok: false, processed: [], skipped: [], error: `the requested renders could not be read: ${asked.error}` };
  const blocked = queue.listJobs({ stage: STAGE_HAND_EDIT_RENDER, state: 'blocked' });
  const processed = [];
  const skipped = [];
  for (const { editId, kind } of asked.data) {
    const subjectId = subjectOf(editId, kind);
    const gaveUp = blocked.find((j) => text(j.subjectId) === subjectId);
    if (gaveUp) {
      const why = `the Mac Mini gave up on it: ${gaveUp.lastError}`;
      const wrote = await catalog.updateRender(editId, kind, { status: 'failed', message: why }, scope);
      if (wrote.ok) {
        queue.clearBlock({ stage: STAGE_HAND_EDIT_RENDER, subjectKind: SUBJECT_HAND_EDIT, subjectId });
        alarm(`The ${kind} of a hand-made edit failed: ${why}`);
      }
      skipped.push({ editId, kind, why });
      continue;
    }
    const { job, created } = enqueueHandEditRender(queue, { editId, kind });
    if (created) processed.push({ editId, kind, jobId: job.id });
    else skipped.push({ editId, kind, why: `job ${job.id} is already waiting` });
  }
  return { ok: true, processed, skipped };
}

/**
 * Render one request. The caller owns the claim. Every return says what
 * happened (`outcome`: ready | failed | moved_on | outage | lost).
 */
async function handEditRenderJob({
  queue,
  job,
  owner,
  catalog = realCatalog(),
  drive = realDrive(),
  driveMedia = null,
  options = {},
  env = process.env,
  ffmpeg = runFfmpeg,
  probe = final.realProbe,
  pictureDuration = final.realPictureDuration,
  exists = fs.existsSync,
  freeBytes = (dir) => require('./ingest.js').freeBytesFor(dir),
  alarm = realAlarm,
  drawPictures = realDrawPictures,
  shelf = null,
  loadShelf = realShelf,
  backdropShelf = null,
  loadBackdrops = realBackdrops,
  io = fs,
  homedir = os.homedir(),
}) {
  const editId = text(job.payload && job.payload.editId);
  const kind = text(job.payload && job.payload.kind);
  const base = { jobId: job.id, editId, kind };
  const scope = scopeFor(options, env);
  const finishedDir = final.resolveFinishedDir(options, env, homedir);
  const media = () => driveMedia || (driveMedia = require('./ingest.js').realDriveClient());
  let name = editId;
  let leaseLost = false;

  const done = (outcome, reason, extra = {}) => {
    const completed = queue.complete(job.id, owner);
    return { ...base, ...extra, outcome, jobAction: completed ? 'completed' : 'none', reason };
  };
  const lostIt = (reason) => {
    leaseLost = true;
    return { ...base, outcome: 'lost', jobAction: 'none', reason };
  };
  const releaseIt = async (reason) => {
    // The note on the row is a courtesy; the job is put back whether or not it lands.
    if (scope) await catalog.updateRender(editId, kind, { status: 'requested', message: `Waiting to try again: ${reason}` }, scope);
    queue.release(job.id, owner, { reason, runAfterMs: RELEASE_HOLD_MS });
    return { ...base, outcome: 'outage', jobAction: 'released', reason };
  };
  const failIt = async (reason) => {
    const wrote = await catalog.updateRender(editId, kind, { status: 'failed', message: reason }, scope);
    if (!wrote.ok) return releaseIt(`the render failed (${reason}), and that could not be written: ${wrote.error}`);
    alarm(`The ${kind} of the hand-made edit "${name}" failed: ${reason}`);
    return done('failed', reason);
  };

  if (!scope || !editId || !FOLDERS[kind]) {
    queue.fail(job.id, owner, 'this render job names no project, edit or kind');
    return { ...base, outcome: 'failed', jobAction: 'failed', reason: 'this render job names no project, edit or kind' };
  }

  const renders = await catalog.getRenders(editId, scope);
  if (!renders.ok) {
    if (renders.status === 404) return done('moved_on', `edit ${editId} is not in the catalog any more`);
    return releaseIt(`the render request could not be read: ${renders.error}`);
  }
  const asked = renders.data[kind];
  if (!asked || !['requested', 'rendering'].includes(asked.status)) return done('moved_on', 'nobody is asking for this render any more');
  const read = await catalog.getHandEdit(editId, scope);
  if (!read.ok) return releaseIt(`edit ${editId} could not be read: ${read.error}`);
  const edit = read.data;
  name = edit.name;
  const listHash = listFingerprint(edit.items);
  const started = await catalog.updateRender(editId, kind, { status: 'rendering', listHash, message: '' }, scope);
  if (!started.ok) return releaseIt(`the render could not be marked as started: ${started.error}`);

  // ── The list, and the recordings it uses ──
  const sources = new Map();
  for (const id of sourceIdsOf(edit.items)) {
    const found = await catalog.getSourceById(id, scope);
    if (!found.ok && found.status !== 404) return releaseIt(`recording ${id} could not be read: ${found.error}`);
    if (found.ok) sources.set(id, found.data);
  }
  // The shelf is resolved ONCE, before the check, so the check and the mix read the same one,
  // and an unreadable shelf is a sentence rather than a throw.
  const trackId = musicTrackOf(edit.items);
  let musicShelf = shelf;
  if (trackId && !musicShelf) {
    try { musicShelf = loadShelf(); } catch (err) { return failIt(`the music shelf could not be read (${err.message})`); }
  }
  const backdropIds = backdropIdsOf(edit.items);
  let backdrops = backdropShelf;
  if (backdropIds.length && !backdrops) {
    try { backdrops = loadBackdrops(); } catch (err) { return failIt(`the backdrop shelf could not be read (${err.message})`); }
  }
  const sound = checkHandEdit(
    { name: edit.name, formatVersion: edit.formatVersion, items: edit.items },
    { projectId: scope.projectId, recordings: sources, shelf: musicShelf || undefined, backdrops: backdrops || undefined },
  );
  if (!sound.ok) return failIt(sound.error);
  // The music: a track on the shelf with a Drive file, fetched once and kept (as the finished video's is).
  let track = null;
  let musicPath = '';
  if (trackId) {
    track = (Array.isArray(musicShelf.tracks) ? musicShelf.tracks : []).find((t) => t && t.id === trackId);
    if (!track || !text(track.driveFileId) || !text(track.fileName)) {
      return failIt(`the edit's music "${trackId}" is not on the music shelf with a Drive file, so it cannot be mixed in`);
    }
    musicPath = path.join(final.resolveMusicDir(options, env, homedir), path.basename(text(track.fileName)));
  }
  // Each backdrop must name a Drive file; the check above has proved it is on the shelf.
  const backdropFiles = new Map();
  for (const id of backdropIds) {
    const entry = (Array.isArray(backdrops.backdrops) ? backdrops.backdrops : []).find((b) => b && b.id === id);
    if (!entry || !text(entry.driveFileId) || !text(entry.fileName)) {
      return failIt(`the backdrop "${id}" is not on the backdrop shelf with a Drive file, so it cannot be used`);
    }
    backdropFiles.set(id, entry);
  }
  const wanted = plan.partsOf(edit.items);
  if (!wanted.ok) return failIt(wanted.why);
  const parts = wanted.parts;
  const clips = parts.filter((p) => p.type === 'clip');
  const totalS = plan.totalSeconds(parts);
  const laid = layoutPictures(parts);
  if (!laid.ok) return failIt(laid.why);

  const ffmpegCheck = ffmpeg(['-hide_banner', '-version'], { timeoutMs: 30 * 1000 });
  if (!ffmpegCheck.ok && ffmpegCheck.reason === FAILURES.FFMPEG_MISSING) {
    return failIt('ffmpeg is not installed on the Mac Mini, so nothing was downloaded. Fix: brew install ffmpeg');
  }

  // ── Room, on this disk and on Drive, before anything is downloaded ──
  const originals = new Map();
  let downloadBytes = 0;
  for (const [id, source] of sources) {
    const cached = text(source.localPath);
    if (cached && exists(cached)) {
      originals.set(id, { path: cached });
      continue;
    }
    const driveFileId = text(source.driveFileId);
    if (!driveFileId) return failIt(`recording ${id} has no Drive file and its original is not on the Mac Mini`);
    const meta = await media().getMetadata(driveFileId);
    if (!meta.ok) {
      if (meta.status === 404) return failIt(`the original of recording ${id} is not on Drive any more`);
      return releaseIt(`Drive could not describe the original of recording ${id}: ${meta.error}`);
    }
    const ext = path.extname(cached).replace(/[^.A-Za-z0-9]/g, '') || '.mov';
    originals.set(id, { driveFileId, ext });
    downloadBytes += Number(meta.data && meta.data.size) || 0;
  }
  const backdropName = (id) => text((backdropFiles.get(id) || {}).title) || id;
  for (const [id, entry] of backdropFiles) {
    const meta = await media().getMetadata(text(entry.driveFileId));
    if (!meta.ok) {
      if (meta.status === 404) return failIt(`the backdrop "${backdropName(id)}" is not on Drive any more`);
      return releaseIt(`Drive could not describe the backdrop "${backdropName(id)}": ${meta.error}`);
    }
    downloadBytes += Number(meta.data && meta.data.size) || 0;
  }
  const first = clips.length ? sources.get(clips[0].sourceId) : plan.CARD_PICTURE;
  const outputBytes = kind === 'preview'
    ? rough.estimateBytes(totalS)
    : finished.estimateOutputBytes({ ranges: plan.rangesOf(parts), width: first.width, height: first.height, fps: first.fps });

  io.mkdirSync(finishedDir, { recursive: true });
  const free = freeBytes(finishedDir);
  if (!free || !free.ok) return failIt(`the free space on the Mac Mini could not be read: ${free && free.error}`);
  const musicBytes = !musicPath || exists(musicPath) ? 0 : MUSIC_ESTIMATE_BYTES;
  const need = downloadBytes + musicBytes + outputBytes + rough.DISK_MARGIN_BYTES;
  if (free.value < need) {
    return failIt(`not enough room on the Mac Mini: ${gb(free.value)} free, ${gb(need)} needed (originals ${gb(downloadBytes)}, music ${gb(musicBytes)}, `
      + `the video about ${gb(outputBytes)}, ${gb(rough.DISK_MARGIN_BYTES)} always left free). Nothing was downloaded`);
  }
  const token = await drive.getAccessToken();
  if (!token.ok) return releaseIt(`Drive sign-in failed: ${token.error}`);
  const storage = await drive.storage(token.data.accessToken);
  if (!storage.ok) return releaseIt(`the room left on Drive could not be read: ${storage.error}`);
  const quota = (storage.data && storage.data.storageQuota) || {};
  if (quota.limit !== undefined) {
    const driveFree = Math.max(0, Number(quota.limit) - Number(quota.usage || 0));
    if (driveFree < outputBytes + DRIVE_MARGIN_BYTES) {
      return failIt(`not enough room on mentor24's Drive: ${gb(driveFree)} free, ${gb(outputBytes + DRIVE_MARGIN_BYTES)} needed `
        + `(the video about ${gb(outputBytes)}, ${gb(DRIVE_MARGIN_BYTES)} left free). Nothing was downloaded`);
    }
  }

  // ── Download, render, upload ──
  const work = path.join(finishedDir, '.work', `hand-${editId}-${kind}`);
  const renderTimeoutMs = (kind === 'export' ? EXPORT_TIMEOUT_FACTOR : 1) * encodeTimeoutMs(totalS);
  const uploadMs = Math.max(LEASE_MARGIN_MS, Math.ceil(outputBytes / SLOWEST_BYTES_PER_MS));
  const renderLeaseMs = renderTimeoutMs + uploadMs + LEASE_MARGIN_MS;
  const leaseMs = Math.max(DOWNLOAD_FLOOR_MS, Math.ceil(downloadBytes / SLOWEST_BYTES_PER_MS)) + renderLeaseMs;
  const beat = (ms) => queue.heartbeat(job.id, owner, { leaseMs: ms }) !== false;
  if (!beat(leaseMs)) return lostIt(`the lease on job ${job.id} was no longer this worker's`);

  try {
    io.mkdirSync(work, { recursive: true });
    if (laid.drawings.length) {
      let drawn;
      try {
        drawn = await drawPictures(laid.drawings, work);
      } catch (err) {
        drawn = { ok: false, why: err.message };
      }
      if (!drawn.ok) return await failIt(`the words could not be drawn: ${drawn.why}`);
    }
    let n = 0;
    for (const [id, original] of originals) {
      if (original.path) continue;
      n += 1;
      const dest = path.join(work, `original-${n}${original.ext}`);
      const got = await final.fetchFromDrive({
        driveMedia: media(), driveFileId: original.driveFileId, dest, io, onProgress: async () => beat(leaseMs),
      });
      if (!got.ok) {
        if (got.leaseLost) return lostIt(`the lease on job ${job.id} was lost during a download`);
        if (got.machine) return await releaseIt(`the original of recording ${id} could not be downloaded: ${got.why}`);
        return await failIt(`the original of recording ${id} could not be fetched: ${got.why}`);
      }
      original.path = dest;
    }

    if (musicPath && !exists(musicPath)) {
      io.mkdirSync(path.dirname(musicPath), { recursive: true });
      const got = await final.fetchFromDrive({ driveMedia: media(), driveFileId: text(track.driveFileId), dest: musicPath, io, onProgress: async () => beat(leaseMs) });
      if (!got.ok) {
        if (got.leaseLost) return lostIt(`the lease on job ${job.id} was lost during a download`);
        if (got.machine) return await releaseIt(`the music track "${trackId}" could not be downloaded: ${got.why}`);
        return await failIt(`the music track "${trackId}" could not be fetched: ${got.why}`);
      }
    }

    // Backdrops: fetched into the work folder, then opened, so one that is not a picture or video is refused by name.
    const backdropPaths = new Map();
    for (const [id, entry] of backdropFiles) {
      const dest = path.join(work, `backdrop-${backdropPaths.size + 1}${path.extname(text(entry.fileName)).replace(/[^.A-Za-z0-9]/g, '')}`);
      const got = await final.fetchFromDrive({ driveMedia: media(), driveFileId: text(entry.driveFileId), dest, io, onProgress: async () => beat(leaseMs) });
      if (!got.ok) {
        if (got.leaseLost) return lostIt(`the lease on job ${job.id} was lost during a download`);
        if (got.machine) return await releaseIt(`the backdrop "${backdropName(id)}" could not be downloaded: ${got.why}`);
        return await failIt(`the backdrop "${backdropName(id)}" could not be fetched: ${got.why}`);
      }
      const opened = probe(dest);
      const hasPicture = opened.ok && ((opened.data && opened.data.streams) || []).some((st) => st && st.codec_type === 'video');
      if (!hasPicture) return await failIt(`the backdrop "${backdropName(id)}" could not be read: ${opened.ok ? 'it has no picture in it' : opened.why}`);
      backdropPaths.set(id, dest);
    }

    const facts = new Map();
    for (const [id, original] of originals) {
      const probed = probe(original.path);
      if (!probed.ok) return await failIt(`recording ${id} could not be measured: ${probed.why}`);
      const streams = (probed.data && probed.data.streams) || [];
      facts.set(id, { data: probed.data, hasAudio: streams.some((s) => s && s.codec_type === 'audio') });
    }
    const picture = clips.length ? finished.pictureFacts(facts.get(clips[0].sourceId).data) : { ok: true, ...plan.CARD_PICTURE };
    if (!picture.ok) return await failIt(`the first clip's recording: ${picture.why}`);

    const ready = parts.map((p) => (p.type === 'clip'
      ? {
        ...p,
        path: originals.get(p.sourceId).path,
        hasAudio: facts.get(p.sourceId).hasAudio,
        greenScreen: p.greenScreen
          ? { ...p.greenScreen, path: backdropPaths.get(p.greenScreen.backdropId), kind: text(backdropFiles.get(p.greenScreen.backdropId).kind) }
          : null,
        broll: p.broll.map((b) => ({ ...b, path: originals.get(b.sourceId).path })),
      }
      : p));
    const script = path.join(work, 'filter.txt');
    const out = path.join(work, 'render.mp4');
    io.writeFileSync(script, plan.filterScript({ parts: ready, ...plan.pictureSize(picture, kind), rate: picture.rate, hasMusic: Boolean(musicPath) }));
    if (!beat(renderLeaseMs)) return lostIt(`the lease on job ${job.id} was lost before the render started`);
    const ran = ffmpeg(plan.renderArgs({ kind, parts: ready, scriptPath: script, outPath: out, fps: picture.fps, rate: picture.rate, musicPath }), { timeoutMs: renderTimeoutMs });
    if (!ran.ok) {
      const detail = text(ran.detail);
      return await failIt(`ffmpeg could not render it: ${detail.length > 600 ? `…${detail.slice(-600)}` : detail}`);
    }
    const length = plan.lengthCheck({ parts: ready, fps: picture.fps, actualS: pictureDuration(out) });
    if (!length.ok) return await failIt(`the video came out the wrong length: ${length.why}`);

    const bytes = io.statSync(out).size;
    const label = text(edit.name).replace(/[\\/]+/g, '-');
    const uploaded = await rough.uploadRender({
      drive, queue, env, file: out, bytes, ...FOLDERS[kind],
      name: `${label} — ${kind} (${editId.slice(0, 8)}-${listHash.slice(0, 6)}).mp4`,
    });
    if (!uploaded.ok) return await failIt(`rendered, but not uploaded: ${uploaded.error}`);
    const wrote = await catalog.updateRender(editId, kind, {
      status: 'ready', driveFileId: uploaded.id, link: `https://drive.google.com/file/d/${uploaded.id}/view`, message: '',
    }, scope);
    if (!wrote.ok) return await releaseIt(`the video is on Drive, but its link could not be written: ${wrote.error}`);
    return done('ready', `${kind} ready: ${uploaded.id}`, { bytes, lengthS: length.actualS, driveFileId: uploaded.id });
  } finally {
    // Originals and the render go after success and after failure. A lost lease
    // leaves the folder to whoever holds the job now.
    if (!leaseLost) {
      io.rmSync(work, { recursive: true, force: true });
      try { io.rmdirSync(path.dirname(work)); } catch { /* another job's folder is in it */ }
    }
  }
}

/** Claim and render up to `max` jobs. The daemon calls it with `max: 1`. */
async function runHandEditRender(options = {}) {
  const { queue, owner = `handedit-${process.pid}`, max = 1 } = options;
  if (!queue) throw new Error('runHandEditRender needs a queue (workers/studio/queue.js)');
  const report = { owner, ready: [], movedOn: [], failed: [], released: [], lost: [] };
  for (let n = 0; n < Math.max(1, Number(max) || 1); n += 1) {
    const job = queue.claim(owner, { stages: [STAGE_HAND_EDIT_RENDER] });
    if (!job) break;
    let result;
    try {
      result = await handEditRenderJob({ ...options, queue, job, owner, options });
    } catch (err) {
      // Left to the queue's retries; if it gives up, the watcher writes the failure on the row.
      const reason = `rendering this edit threw an error: ${err.message}`;
      queue.fail(job.id, owner, reason);
      result = { jobId: job.id, outcome: 'failed', jobAction: 'failed', reason };
    }
    const bucket = { ready: report.ready, moved_on: report.movedOn, failed: report.failed, outage: report.released, lost: report.lost }[result.outcome];
    bucket.push(result);
    if (result.outcome === 'outage') break;
  }
  report.ok = !report.failed.length && !report.released.length;
  return report;
}

module.exports = {
  runHandEditRender,
  handEditRenderJob,
  watchHandEditRenders,
  enqueueHandEditRender,
  STAGE_HAND_EDIT_RENDER,
  STAGE_HAND_EDIT_RENDER_WATCH,
  WATCH_EVERY_MS,
  FOLDERS,
};
