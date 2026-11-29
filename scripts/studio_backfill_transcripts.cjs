#!/usr/bin/env node
'use strict';

/**
 * npm run studio:backfill-transcripts [-- --apply]
 *
 * Studio Phase 2 · 3 of 6 (86bcdejzm). The proxy pass queues a transcription
 * for every recording that reaches `ready` from now on. A recording that
 * reached `ready` BEFORE that existed — IMG_1962, the first one — was never
 * handed on, and nothing would ever go back for it. This does, once.
 *
 * It lists every source in the Studio project that is `ready`, is not a
 * plate, has no transcript row, and has no transcribe job already waiting on
 * this machine's queue, and puts a transcribe job on the queue for each.
 *
 * DRY RUN BY DEFAULT. Without `--apply` it reads the catalog and the queue and
 * says what it WOULD enqueue, writing nothing. With `--apply` it enqueues —
 * into the LOCAL queue only (~/Studio/queue.sqlite, or STUDIO_QUEUE_FILE), so
 * it must run on the Mini, where the daemon reads that queue. It never writes
 * to the catalog: the transcribe pass does that when it runs the job.
 *
 * Run twice, the second run enqueues nothing: the first run's jobs are on the
 * queue (and later, their transcripts are in the catalog), and both are
 * reasons to skip.
 *
 * IT REFUSES ANYWHERE BUT THE STUDIO WORKER'S MACHINE, and when the queue
 * file is not already there. Opening a queue creates the file, so a run on the
 * MacBook used to make a fresh empty queue, enqueue into it, print
 * "Enqueued 1" — and no worker ever reads that file (round-1 review,
 * 86bcdejzm). The daemon creates the real one when it first starts, so a
 * missing file means "not the machine, or the worker never ran here".
 *
 * Exit 0 ran (whatever it found), 1 could not read the catalog or the queue,
 * 2 not configured, or cannot tell which machine this is, or no queue file
 * here, 3 another machine owns studio-worker (lib/nodeRoles.js).
 */

const fs = require('node:fs');
const path = require('node:path');

const { checkRole } = require('../lib/nodeRoles.js');

const { openQueue, STATES, jobsBySubject, subjectJob, RETRY_BLOCKED_COMMAND } = require('../workers/studio/queue.js');
const { resolveQueueFile, ROLE } = require('../workers/studio/daemon.js');
const { laneFor } = require('../workers/studio/proxyPass.js');
const { enqueueTranscribe, STAGE_TRANSCRIBE } = require('../workers/studio/transcribePass.js');
const { scopeFor } = require('../workers/studio/ingest.js');

/** The most sources one read returns (lib/storeLimit.js's ceiling). */
const SOURCE_LIMIT = 1000;
/** listTranscriptStates takes at most this many ids per request. */
const STATE_CHUNK = 500;

function text(value) {
  return String(value == null ? '' : value).trim();
}

/**
 * Which sources need a transcription queued, and why each other one does not.
 * Pure, so the rule is tested without a database or a queue.
 *
 *   sources      — catalog rows (videoSourcesStore shape)
 *   transcribed  — the set of source ids (lower-cased) that HAVE a transcript row
 *   queued       — source id → { state, jobId, lastError } for each transcribe job
 *                  pending, running or BLOCKED (jobsBySubject); a plain Set of
 *                  ids is read as live jobs
 *
 * A blocked job is NOT waiting (SC-935): it is its own list with its reason,
 * and `npm run studio:retry-blocked` puts it back once that reason is fixed.
 */
function planBackfill({ sources, transcribed, queued }) {
  const plan = { enqueue: [], skipped: [], blocked: [] };
  for (const row of sources) {
    const id = text(row.id);
    // The catalog keeps no filename; the downloaded file's name is the one a
    // person recognises (IMG_1962.MOV).
    const name = (text(row.localPath) && path.basename(text(row.localPath))) || id;
    const entry = { id, name };
    if (text(row.state) !== 'ready') continue; // not this tool's business until it is ready
    if (laneFor(row) === 'plates') {
      plan.skipped.push({ ...entry, why: 'a plate — plates are not transcribed' });
    } else if (transcribed.has(id.toLowerCase())) {
      plan.skipped.push({ ...entry, why: 'already has a transcript row' });
    } else if (subjectJob(queued, id) && subjectJob(queued, id).state === STATES.BLOCKED) {
      const job = subjectJob(queued, id);
      plan.blocked.push({ ...entry, jobId: job.jobId, why: text(job.lastError) || 'no reason was recorded' });
    } else if (subjectJob(queued, id)) {
      plan.skipped.push({ ...entry, why: 'a transcribe job is already on the queue' });
    } else {
      plan.enqueue.push(entry);
    }
  }
  return plan;
}

/** Source id → its transcribe job, for each one still live or blocked on this queue. */
function queuedSourceIds(queue) {
  return jobsBySubject(queue, STAGE_TRANSCRIBE);
}

async function readCatalog(catalog, scope) {
  const listed = await catalog.listSources(SOURCE_LIMIT, scope);
  if (!listed.ok) return { ok: false, error: `the source list could not be read: ${listed.error}` };
  const sources = listed.data;
  const ready = sources.filter((s) => text(s.state) === 'ready').map((s) => text(s.id));
  const transcribed = new Set();
  for (let i = 0; i < ready.length; i += STATE_CHUNK) {
    const states = await catalog.listTranscriptStates(ready.slice(i, i + STATE_CHUNK), scope);
    if (!states.ok) return { ok: false, error: `transcript states could not be read: ${states.error}` };
    for (const key of Object.keys(states.data)) transcribed.add(key);
  }
  return { ok: true, sources, transcribed, truncated: sources.length >= SOURCE_LIMIT };
}

/**
 * The whole run, with its dependencies passed in so the test drives a real
 * queue and a fake catalog. Returns the plan and what was enqueued.
 */
async function runBackfill({ queue, catalog, scope, apply = false }) {
  const read = await readCatalog(catalog, scope);
  if (!read.ok) return { ok: false, error: read.error };
  const plan = planBackfill({ sources: read.sources, transcribed: read.transcribed, queued: queuedSourceIds(queue) });
  const enqueued = [];
  if (apply) {
    for (const entry of plan.enqueue) {
      const { job, created } = enqueueTranscribe(queue, { sourceId: entry.id });
      enqueued.push({ ...entry, jobId: job.id, created });
    }
  }
  return { ok: true, apply, plan, enqueued, truncated: read.truncated };
}

function report(result) {
  const lines = [];
  const { plan } = result;
  const verb = result.apply ? 'Enqueued' : 'Would enqueue';
  lines.push(`${verb} ${plan.enqueue.length} transcription(s):`);
  for (const e of result.apply ? result.enqueued : plan.enqueue) {
    lines.push(`  ${e.name} (${e.id})${e.jobId ? ` — job ${e.jobId}${e.created ? '' : ', already there'}` : ''}`);
  }
  const blocked = plan.blocked || [];
  if (!plan.enqueue.length && !blocked.length) {
    lines.push('  (none — every ready recording is transcribed, queued, or a plate)');
  }
  if (blocked.length) {
    lines.push(`${blocked.length} BLOCKED — these will not be transcribed until an agent session fixes the reason, then runs `
      + `${RETRY_BLOCKED_COMMAND} -- --job <job number> --apply:`);
    for (const b of blocked) lines.push(`  ${b.name} (${b.id}) — job ${b.jobId}: ${b.why}`);
  }
  if (plan.skipped.length) {
    lines.push(`Skipped ${plan.skipped.length} ready source(s):`);
    for (const s of plan.skipped) lines.push(`  ${s.name} (${s.id}) — ${s.why}`);
  }
  if (result.truncated) {
    lines.push(`CANNOT TELL about the rest: the catalog returned its ceiling of ${SOURCE_LIMIT} sources, `
      + 'so older ones were not looked at. Raise the limit or page the read before trusting "none".');
  }
  if (!result.apply && plan.enqueue.length) lines.push('Dry run — nothing was written. Add --apply to enqueue.');
  return lines.join('\n');
}

/**
 * Why this machine must not run the backfill, or null if it may. Pure, so the
 * refusal is tested without a real identity file or queue.
 *
 *   role        — lib/nodeRoles.js checkRole() verdict for studio-worker
 *   queueFile   — the path the daemon reads
 *   queueExists — whether that file is already there
 */
function refuseHere({ role, queueFile, queueExists }) {
  if (role.verdict === 'other-node') {
    return { code: 3, message: `Refused: ${ROLE} is owned by ${role.owner} and this machine is ${role.node.name}. `
      + `A job queued here would sit in a file no worker reads. Run this on ${role.owner}.` };
  }
  if (role.verdict !== 'owned') {
    return { code: 2, message: `Refused — cannot tell whether this machine runs the Studio worker:\n${role.message}` };
  }
  if (!queueExists) {
    return { code: 2, message: `Refused: there is no queue at ${queueFile}. The Studio worker creates it when it first `
      + 'starts, so either it has never run on this machine or STUDIO_QUEUE_FILE points somewhere else. '
      + 'Nothing was created, so nothing was queued.' };
  }
  return null;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const apply = argv.includes('--apply');
  const scope = scopeFor({}, env);
  if (!scope || !text(env.SUPABASE_URL)) {
    console.error('Not configured: STUDIO_PROJECT_ID and SUPABASE_URL must be set — this runs with the '
      + "Studio worker's own settings (doppler run --scope ~/Studio --project starcaster --config prd).");
    return 2;
  }
  const queueFile = resolveQueueFile({}, env);
  const refused = refuseHere({ role: checkRole(ROLE), queueFile, queueExists: fs.existsSync(queueFile) });
  if (refused) {
    console.error(refused.message);
    return refused.code;
  }
  let queue;
  try {
    queue = openQueue(queueFile);
  } catch (err) {
    console.error(`The queue at ${queueFile} could not be opened: ${err.message}`);
    return 1;
  }
  try {
    const catalog = {
      listSources: require('../lib/videoSourcesStore.js').listSources,
      listTranscriptStates: require('../lib/videoTranscriptsStore.js').listTranscriptStates,
    };
    const result = await runBackfill({ queue, catalog, scope, apply });
    if (!result.ok) {
      console.error(`Could not tell: ${result.error}`);
      return 1;
    }
    console.log(`Queue: ${path.resolve(queueFile)} · project ${scope.projectId}`);
    console.log(report(result));
    return 0;
  } finally {
    queue.close();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  });
}

module.exports = { planBackfill, queuedSourceIds, refuseHere, runBackfill, report, main, SOURCE_LIMIT };
