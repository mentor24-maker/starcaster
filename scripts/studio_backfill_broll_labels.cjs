#!/usr/bin/env node
'use strict';

/**
 * npm run studio:backfill-broll-labels [-- --apply]
 *
 * SC-996. The Mac Mini's cutaway-name watch (workers/studio/brollLabelPass.js)
 * looks at the saved edits every few minutes and queues a name for each stretch
 * of a recording that a cutaway with no label of Dane's own plays. This does
 * the same look once, right now, for edits saved before that existed (or when
 * he does not want to wait for the next look).
 *
 * DRY RUN BY DEFAULT: without `--apply` it reads the edits, the proposals kept
 * and the queue, and says what it WOULD queue, writing nothing. With `--apply`
 * it queues into the LOCAL queue only (~/Studio/queue.sqlite), so it must run
 * on the Mini, where the daemon reads it. It never writes a proposal itself:
 * the pass does that when it runs each job, and it obeys Pause AI and the
 * daily limit then. Run twice, the second run queues nothing.
 *
 * Exit 0 ran, 1 could not read the catalog or queue, 2 not configured / cannot
 * tell the machine / no queue file here, 3 another machine owns studio-worker.
 */

const fs = require('node:fs');
const path = require('node:path');

const { checkRole } = require('../lib/nodeRoles.js');
const { openQueue } = require('../workers/studio/queue.js');
const { resolveQueueFile, ROLE } = require('../workers/studio/daemon.js');
const { scopeFor } = require('../workers/studio/ingest.js');
const pass = require('../workers/studio/brollLabelPass.js');
const { refuseHere } = require('./studio_backfill_transcripts.cjs');

const text = (value) => String(value == null ? '' : value).trim();

/** The whole run, with its dependencies passed in so the test drives a real queue and a fake catalog. */
async function runBackfill({ queue, catalog, scope, apply = false, now = Date.now }) {
  const read = await pass.readNeeds({ catalog, scope });
  if (!read.ok) return { ok: false, error: read.error };
  const live = new Set([...queue.listJobs({ stage: pass.STAGE_BROLL_LABEL, state: 'pending' }),
    ...queue.listJobs({ stage: pass.STAGE_BROLL_LABEL, state: 'running' })].map((j) => text(j.subjectId)));
  const enqueue = [];
  const skipped = [];
  // A stretch whose job was blocked lately is left alone, as the watcher does.
  const held = new Set(queue.listJobs({ stage: pass.STAGE_BROLL_LABEL, state: 'blocked' })
    .filter((j) => now() - Number(j.updatedAt) < pass.RETRY_BLOCKED_AFTER_MS).map((j) => text(j.subjectId)));
  for (const s of read.needed) (live.has(s.key) || held.has(s.key) ? skipped : enqueue).push(s);
  const enqueued = [];
  if (apply) {
    for (const s of enqueue) {
      const { job, created } = pass.enqueueBrollLabel(queue, s);
      enqueued.push({ ...s, jobId: job.id, created });
    }
  }
  return { ok: true, apply, enqueue, skipped, enqueued, truncated: read.truncated };
}

function report(result) {
  const lines = [];
  lines.push(`${result.apply ? 'Queued' : 'Would queue'} ${result.enqueue.length} cutaway name(s) (one picture read each):`);
  for (const s of result.apply ? result.enqueued : result.enqueue) {
    lines.push(`  recording ${s.sourceId} at ${s.atS} s${s.jobId ? ` — job ${s.jobId}${s.created ? '' : ', already there'}` : ''}`);
  }
  if (!result.enqueue.length) lines.push('  (none — every unlabelled cutaway has a proposal or a job already)');
  if (result.skipped.length) lines.push(`Skipped ${result.skipped.length}: a job for that stretch is already waiting or was blocked in the last 6 hours.`);
  if (result.truncated) lines.push('CANNOT TELL about edits past the newest 500: the read stopped at its ceiling.');
  if (!result.apply && result.enqueue.length) lines.push('Dry run — nothing was written. Add --apply to queue them.');
  return lines.join('\n');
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
    const result = await runBackfill({ queue, catalog: pass.realCatalog(), scope, apply });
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

module.exports = { runBackfill, report, main };
