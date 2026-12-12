'use strict';

/**
 * The CUTAWAY-LABEL PASS — a proposed name for each cutaway in a hand-made
 * edit, read off the picture (SC-996). The rules are lib/brollLabels.js.
 *
 *   watchBrollLabels  a WATCHER (clock-driven; the website cannot reach this
 *                     queue, so a save cannot queue anything itself): every
 *                     few minutes it reads the saved edits, finds each stretch
 *                     of a recording that a cutaway with no label of Dane's
 *                     own plays, and puts one `broll_label` job on the queue
 *                     for each stretch that has no proposal yet.
 *   brollLabelJob     one job: take ONE still from the middle of that stretch
 *                     (the recording's proxy, so no download), ask the AI door
 *                     for the most prominent words on screen (at most five),
 *                     and keep the answer in video_broll_labels, read back.
 *
 * The proposal belongs to the STRETCH (recording + second), so one stretch
 * used twice, or in two edits, is read once; and "nothing readable" is kept
 * too, so a bare screen is not looked at again on every save. The pass never
 * writes an edit: a label Dane typed is in the edit and is never read for,
 * and the Editor decides what to show.
 *
 * PAID, so it obeys the Pause AI switch and the daily limit like the other
 * paid passes (aiPause.js, dailyLimit.js): paused, the job is put back and no
 * AI call is made.
 *
 * A machine problem (no AI provider able to pay, a dropped connection) puts the job back
 * for an hour with no attempt spent. A recording whose proxy file is not on
 * this disk is put back for an hour too, because the file comes back with the
 * next proxy run; nothing is read for a picture that cannot be taken.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rules = require('../../lib/brollLabels.js');
const aiClient = require('../../lib/aiClient.js');
const labelsStore = require('../../lib/videoBrollLabelsStore.js');
const handEditsStore = require('../../lib/videoHandEditsStore.js');
const videoSourcesStore = require('../../lib/videoSourcesStore.js');
const { holdIfPaused, reportWaiting } = require('./aiPause.js');
const { holdIfOverLimit, realLimitCatalog } = require('./dailyLimit.js');
const { runFfmpeg, FAILURES } = require('./proxy.js');

const FEATURE = 'studio_broll_label';
const STAGE_BROLL_LABEL = 'broll_label';
const STAGE_BROLL_LABEL_WATCH = 'broll_label.watch';
const SUBJECT_BROLL_STRETCH = 'broll_stretch';
const BROLL_LABEL_WATCH_EVERY_MS = 5 * 60 * 1000;
const WATCH_LIMIT = 500;
/** A stretch whose job was blocked (failed 5 times) is not queued again for this long. */
const RETRY_BLOCKED_AFTER_MS = 6 * 60 * 60 * 1000;
const MACHINE_HOLD_MS = 60 * 60 * 1000;
const CATALOG_HOLD_MS = 15 * 60 * 1000;
const STILL_TIMEOUT_MS = 2 * 60 * 1000;
const LEASE_MS = 5 * 60 * 1000;

const text = (value) => String(value == null ? '' : value).trim();
const scopeFor = (options, env) => require('./ingest.js').scopeFor(options, env);

function realCatalog() {
  return {
    listHandEdits: handEditsStore.listHandEdits,
    listLabels: labelsStore.listLabels,
    saveLabel: labelsStore.saveLabel,
    getSourceById: videoSourcesStore.getSourceById,
    ...realLimitCatalog(),
  };
}

function enqueueBrollLabel(queue, { sourceId, atS }) {
  return queue.enqueue({
    stage: STAGE_BROLL_LABEL,
    subjectKind: SUBJECT_BROLL_STRETCH,
    subjectId: rules.stretchKey(sourceId, atS),
    payload: { sourceId, atS },
  });
}

/**
 * Which stretches of these edits still need a proposal: those of cutaways with
 * no label, minus those that already have a row. `have` is a Set of keys.
 * Pure, so the backfill command and the watcher agree.
 */
function stretchesNeeded(edits, have) {
  const wanted = new Map();
  for (const edit of edits || []) {
    for (const s of rules.unlabelledStretches(edit.items)) if (!have.has(s.key)) wanted.set(s.key, s);
  }
  return [...wanted.values()];
}

/** The edits and the proposals already kept, or the reason one could not be read. */
async function readNeeds({ catalog, scope }) {
  const edits = await catalog.listHandEdits(WATCH_LIMIT, scope);
  if (!edits.ok) return { ok: false, error: `the edits could not be read: ${edits.error}` };
  const kept = await catalog.listLabels(null, scope);
  if (!kept.ok) return { ok: false, error: `the proposals could not be read: ${kept.error}` };
  const have = new Set(kept.data.map((l) => rules.stretchKey(l.sourceId, l.atS)));
  return { ok: true, needed: stretchesNeeded(edits.data, have), truncated: edits.data.length >= WATCH_LIMIT };
}

async function watchBrollLabels({ queue, env = process.env, options = {}, catalog = realCatalog() } = {}) {
  const scope = scopeFor(options, env);
  if (!scope) return { ok: true, processed: [], skipped: [], failed: [], notConfigured: 'STUDIO_PROJECT_ID is not set' };
  const read = await readNeeds({ catalog, scope });
  if (!read.ok) return { ok: false, processed: [], skipped: [], failed: [], error: read.error };
  const processed = [];
  const skipped = [];
  const now = options.now || Date.now;
  const blocked = queue.listJobs({ stage: STAGE_BROLL_LABEL, state: 'blocked' });
  for (const s of read.needed) {
    // A stretch that keeps failing is left alone, or every watch would spend 5 more tries on it.
    const held = blocked.find((j) => text(j.subjectId) === s.key && now() - Number(j.updatedAt) < RETRY_BLOCKED_AFTER_MS);
    if (held) {
      skipped.push({ key: s.key, why: `its job ${held.id} is blocked: ${held.lastError}` });
      continue;
    }
    const { job, created } = enqueueBrollLabel(queue, s);
    if (created) processed.push({ key: s.key, jobId: job.id });
    else skipped.push({ key: s.key, why: `job ${job.id} is already waiting` });
  }
  return { ok: true, processed, skipped, failed: [], truncated: read.truncated };
}

/** The recording file to take the still from: the proxy, else the original, else null. */
function stillSource(source, exists = fs.existsSync) {
  for (const p of [text(source.proxyPath), text(source.localPath)]) if (p && exists(p)) return p;
  return null;
}

/** Take one JPEG still; returns its bytes or `{ error }`. */
function takeStill({ inputPath, atS, ffmpeg = runFfmpeg, tmpDir = os.tmpdir() }) {
  const dir = fs.mkdtempSync(path.join(tmpDir, 'broll-label-'));
  const out = path.join(dir, 'still.jpg');
  try {
    const ran = ffmpeg(rules.stillArgs(inputPath, atS, out), { timeoutMs: STILL_TIMEOUT_MS });
    if (!ran.ok) return { error: ran.detail || ran.reason, machine: ran.reason === FAILURES.FFMPEG_MISSING };
    if (!fs.existsSync(out)) return { error: `ffmpeg made no picture at ${atS} s (the recording may be shorter than that)` };
    return { bytes: fs.readFileSync(out) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function readStill({ bytes, scope, subject, door, generate = aiClient.generate }) {
  return generate({
    feature: FEATURE,
    scope: scope || undefined,
    tier: 'fast',
    json: true,
    subject,
    system: rules.SYSTEM,
    messages: [{ role: 'user', content: rules.PROMPT, files: [{ mimeType: 'image/jpeg', base64: bytes.toString('base64') }] }],
  }, door || {});
}

async function brollLabelJob({
  queue, job, owner, catalog = realCatalog(), options = {}, env = process.env,
  door, generate, ffmpeg = runFfmpeg, exists = fs.existsSync, tmpDir,
}) {
  const payload = job && job.payload && typeof job.payload === 'object' ? job.payload : {};
  const parsed = payload.sourceId ? { sourceId: text(payload.sourceId), atS: Number(payload.atS) } : rules.parseStretchKey(job.subjectId);
  const base = { jobId: job.id, key: text(job.subjectId) };
  const scope = scopeFor(options, env);
  const finish = (outcome, reason, extra = {}) => ({
    ...base, ...extra, outcome, jobAction: queue.complete(job.id, owner) ? 'completed' : 'none', reason,
  });
  const block = (reason) => {
    queue.block({ stage: STAGE_BROLL_LABEL, subjectKind: SUBJECT_BROLL_STRETCH, subjectId: text(job.subjectId) || 'unknown', reason, payload: job.payload || null, jobId: job.id });
    return { ...base, outcome: 'blocked', jobAction: 'blocked', reason };
  };
  const release = (reason, holdMs = CATALOG_HOLD_MS) => {
    const released = typeof queue.release === 'function' ? queue.release(job.id, owner, { reason, runAfterMs: holdMs }) : false;
    if (!released) queue.fail(job.id, owner, reason);
    return { ...base, outcome: 'outage', jobAction: released ? 'released' : 'failed', reason };
  };

  if (!parsed || !parsed.sourceId || !Number.isInteger(parsed.atS)) return block('this job names no recording and second');
  if (!scope) return block('STUDIO_PROJECT_ID is not set, so the recording cannot be read in its project. Fix: set STUDIO_PROJECT_ID.');
  const { sourceId, atS } = parsed;

  // Read once: a stretch that already has a proposal is never read again.
  const kept = await catalog.listLabels([sourceId], scope);
  if (!kept.ok) return release(`the proposals could not be read: ${kept.error}`);
  if (kept.data.some((l) => l.atS === atS)) return finish('kept', `${base.key} already has a proposal`);

  const found = await catalog.getSourceById(sourceId, scope);
  if (!found.ok) {
    // Gone from the catalog: block the stretch (the watcher then leaves it alone for 6 h) instead of
    // completing quietly, or every watch would queue a fresh job for it.
    return found.status === 404 ? block(`recording ${sourceId} is not in the catalog any more`)
      : release(`recording ${sourceId} could not be read: ${found.error}`);
  }
  const inputPath = stillSource(found.data, exists);
  if (!inputPath) return release(`recording ${sourceId} has no proxy or original on this disk, so no picture can be taken yet`, MACHINE_HOLD_MS);

  if (!queue.heartbeat(job.id, owner, { leaseMs: LEASE_MS })) {
    return { ...base, outcome: 'lost', jobAction: 'none', reason: `the lease on job ${job.id} was no longer this worker's` };
  }

  const still = takeStill({ inputPath, atS, ffmpeg, tmpDir });
  if (still.error) {
    if (still.machine) return release(`ffmpeg is not installed on the Mac Mini: ${still.error}`, MACHINE_HOLD_MS);
    queue.fail(job.id, owner, still.error);
    return { ...base, outcome: 'failed', jobAction: 'failed', reason: still.error };
  }

  const answered = await readStill({ bytes: still.bytes, scope, subject: { sourceId }, door, generate });
  if (!answered.ok && !(answered.code === 'bad_json' && answered.text)) {
    // The door has no 'network' code: a dropped connection arrives as no_answer (momentsPass.js reads it the same way).
    const machine = answered.code === 'no_provider'
      || (answered.code === 'no_answer' && !/no answer within/i.test(text(answered.error)));
    if (machine) {
      return release(`no AI provider could read the picture (${text(answered.error)}); the Mac Mini tries again in an hour`, MACHINE_HOLD_MS);
    }
    queue.fail(job.id, owner, text(answered.error) || 'the AI did not answer');
    return { ...base, outcome: 'failed', jobAction: 'failed', reason: text(answered.error) };
  }
  let said = answered.json;
  if (!said || typeof said !== 'object') {
    // A reply cut off mid-JSON must not become the label: take the "words" value or fail the job.
    const m = /"words"\s*:\s*"([^"]*)"/.exec(text(answered.text));
    if (!m) {
      queue.fail(job.id, owner, 'the AI reply was not readable JSON');
      return { ...base, outcome: 'failed', jobAction: 'failed', reason: 'the AI reply was not readable JSON' };
    }
    said = { words: m[1] };
  }
  const verdict = rules.readAnswer({ json: said, text: answered.text });
  const saved = await catalog.saveLabel({
    sourceId, atS, state: verdict.state, label: verdict.label || '', model: text(answered.model),
  }, scope);
  if (!saved.ok) return release(`the proposal for ${base.key} could not be kept: ${saved.error}`);
  // Read back: what the database holds is what was sent.
  if (saved.data.state !== verdict.state || saved.data.label !== (verdict.label || '')) {
    return release(`the proposal for ${base.key} was written but read back differently`);
  }
  return finish('written', verdict.state === 'read' ? `named it "${verdict.label}"` : 'nothing on screen was readable', {
    state: verdict.state, label: verdict.label || '',
  });
}

async function runBrollLabel(options = {}) {
  const { queue, owner = `brolllabel-${process.pid}`, max = 1 } = options;
  if (!queue) throw new Error('runBrollLabel needs a queue (workers/studio/queue.js)');
  const report = { owner, written: [], kept: [], movedOn: [], failed: [], blocked: [], released: [], lost: [] };
  const env = options.env || process.env;
  for (let n = 0; n < Math.max(1, Number(max) || 1); n += 1) {
    const job = queue.claim(owner, { stages: [STAGE_BROLL_LABEL] });
    if (!job) break;
    const scope = scopeFor(options, env);
    const paused = await holdIfPaused({ queue, job, owner, scope, options });
    if (paused) {
      (report.paused = report.paused || []).push(paused);
      await reportWaiting({ queue, scope, options });
      break;
    }
    const capped = await holdIfOverLimit({ queue, job, owner, scope, catalog: options.catalog || realCatalog(), options });
    if (capped) {
      (report.paused = report.paused || []).push(capped);
      break;
    }
    let result;
    try {
      result = await brollLabelJob({ ...options, queue, job, owner, options });
    } catch (err) {
      const reason = `naming this cutaway threw an error: ${err.message}`;
      queue.fail(job.id, owner, reason);
      result = { jobId: job.id, key: text(job.subjectId), outcome: 'failed', jobAction: 'failed', reason };
    }
    const bucket = {
      written: report.written, kept: report.kept, moved_on: report.movedOn, failed: report.failed,
      blocked: report.blocked, outage: report.released, lost: report.lost,
    }[result.outcome] || report.failed;
    bucket.push(result);
    if (result.outcome === 'outage') break;
  }
  report.ok = !report.failed.length && !report.blocked.length && !report.released.length;
  return report;
}

module.exports = {
  runBrollLabel, brollLabelJob, watchBrollLabels, enqueueBrollLabel, stretchesNeeded, readNeeds, realCatalog,
  stillSource, takeStill,
  STAGE_BROLL_LABEL, STAGE_BROLL_LABEL_WATCH, SUBJECT_BROLL_STRETCH, BROLL_LABEL_WATCH_EVERY_MS, RETRY_BLOCKED_AFTER_MS, FEATURE,
};
