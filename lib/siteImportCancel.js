'use strict';

/**
 * The parts of the site-import worker that decide what a Cancel does (SC-1110).
 *
 * They live here, not in scripts/site_import_worker.mjs, because that file
 * starts a worker the moment it is loaded and so cannot be tested; the worker
 * calls these and a test drives them with a fake store.
 *
 * `store` is lib/siteImportStore.js (or a fake with the same calls).
 */

function cancellationRequested(job) {
  return Boolean(job && job.checkpoints && job.checkpoints.cancelRequested);
}

/**
 * Save one stage's output into the job's `checkpoints` WITHOUT overwriting
 * the rest. A Cancel pressed while the stage ran sits in the same column; the
 * copy of the job the stage read at its start does not have it, so writing
 * that copy back would silently undo the Cancel.
 */
async function saveStageCheckpoint(store, jobId, stage, data, now = () => new Date().toISOString()) {
  return store.mergeCheckpoints(jobId, () => ({ [stage]: { at: now(), ...data } }));
}

/** End a job the operator cancelled. */
async function markCancelled(store, jobId, now = () => new Date().toISOString()) {
  return store.updateJob(jobId, {
    status: 'failed',
    error: 'Cancelled by operator',
    finished_at: now(),
  });
}

/**
 * Run the stages in order, looking for a Cancel before each one and once more
 * after the last (a stage that stopped early because of a Cancel, or a Cancel
 * pressed during the final stage, must still end the job as cancelled).
 *
 * Returns { cancelled: true } or { cancelled: false, job }. Throws what the
 * store or a stage throws.
 */
async function runStages({ store, job, stages, refresh, enter, run }) {
  for (const stage of stages) {
    job = await refresh(job);
    if (cancellationRequested(job)) {
      return { cancelled: true, before: stage.name, job };
    }
    job = await enter(job, stage);
    job = await run(job, stage);
  }
  const last = await refresh(job);
  if (cancellationRequested(last)) return { cancelled: true, before: null, job: last };
  return { cancelled: false, job: last };
}

module.exports = { cancellationRequested, saveStageCheckpoint, markCancelled, runStages };
