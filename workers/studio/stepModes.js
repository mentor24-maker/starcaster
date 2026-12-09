'use strict';

/**
 * Auto or Manual for each paid Reel Spinner step, as the Studio worker reads it
 * (SC-967). Steps: 'moments', 'recut', 'youtube_copy'.
 *
 * AUTO is how Reel Spinner has always behaved: the step is queued by itself.
 * MANUAL means it is queued only after Dane presses its button on the Footage
 * screen, which writes a row to video_studio_step_requests. The watchers below
 * (momentsPass.watchRescores, recutPass.watchSentBack,
 * youtubeCopyPass.watchYoutubeCopy) read those rows, queue the job and delete
 * the row; a second press is the same row, and a live job for the subject is
 * the same job, so it queues nothing twice.
 *
 * A catalog with no `getStepModes` (an older test's stub) counts as AUTO, the
 * way a missing `getMomentsBySource` already does. A mode that CANNOT be read
 * counts as MANUAL: spending by mistake is worse than waiting.
 */

const store = require('../../lib/videoStudioStepModesStore.js');

/** The catalog functions a real pass wires in. */
function realStepCatalog() {
  return {
    getStepModes: store.getStepModes,
    listStepRequests: store.listStepRequests,
    clearStepRequest: store.clearStepRequest,
    markStepQueued: store.markStepQueued,
  };
}

/**
 * @returns {Promise<{ manual: boolean, unreadable: string, requests: Map<string, string> }>}
 *   `requests` maps a lower-cased subject id to when it was asked for.
 */
async function stepGate({ step, scope, catalog }) {
  const none = { manual: false, unreadable: '', requests: new Map(), pending: new Map() };
  if (!catalog || typeof catalog.getStepModes !== 'function') return none;
  let modes;
  try {
    modes = await catalog.getStepModes(scope);
  } catch (err) {
    modes = { ok: false, error: err.message };
  }
  if (!modes || !modes.ok) {
    return { manual: true, unreadable: `the ${step} mode could not be read (${(modes && modes.error) || 'no answer'}), so it counts as Manual`, requests: new Map(), pending: new Map() };
  }
  if (modes.data[step] !== 'manual') return none;
  let asked;
  try {
    asked = await catalog.listStepRequests(step, scope);
  } catch (err) {
    asked = { ok: false, error: err.message };
  }
  if (!asked || !asked.ok) {
    return { manual: true, unreadable: `the ${step} button presses could not be read (${(asked && asked.error) || 'no answer'})`, requests: new Map(), pending: new Map() };
  }
  // `requests` is every press still on file; `pending` is the ones the worker has
  // not yet turned into a job. A request stays on file while its job is live, so
  // the screen can say "queued" and not "waiting for you" (SC-967 send-back).
  const requests = new Map();
  const pending = new Map();
  for (const r of asked.data) {
    const key = String(r.subjectId).toLowerCase();
    requests.set(key, r.requestedAt);
    if (!r.queuedAt) pending.set(key, r.requestedAt);
  }
  return { manual: true, unreadable: '', requests, pending };
}

/** Delete an answered request. Best effort: a request left behind only re-queues the same live job. */
async function answerRequest({ step, subjectId, scope, catalog }) {
  if (!catalog || typeof catalog.clearStepRequest !== 'function') return;
  try { await catalog.clearStepRequest({ step, subjectId }, scope); } catch { /* see above */ }
}

/** The job is queued (or already was): keep the request on file, marked queued, until the job settles. */
async function markQueued({ step, subjectId, scope, catalog }) {
  if (!catalog || typeof catalog.markStepQueued !== 'function') return;
  try { await catalog.markStepQueued({ step, subjectId }, scope); } catch { /* the next tick marks it again */ }
}

/**
 * Run first on each watcher tick: a queued request whose job is no longer live
 * (finished, or died) is over, so delete it. That is what turns the screen from
 * "queued on the Mini" back into whatever is now true. Never touches a request
 * that has not been queued yet, or one whose job is still pending or running.
 */
async function settleRequests({ step, stage, queue, scope, catalog }) {
  if (!catalog || typeof catalog.listStepRequests !== 'function' || typeof catalog.clearStepRequest !== 'function') return;
  try {
    const asked = await catalog.listStepRequests(step, scope);
    if (!asked || !asked.ok) return;
    const queued = asked.data.filter((r) => r.queuedAt);
    if (!queued.length) return;
    const live = new Set(queue.listJobs({ stage })
      .filter((j) => j.state === 'pending' || j.state === 'running')
      .map((j) => String(j.subjectId).toLowerCase()));
    for (const r of queued) {
      if (!live.has(String(r.subjectId).toLowerCase())) await answerRequest({ step, subjectId: r.subjectId, scope, catalog });
    }
  } catch { /* a settle that fails leaves the row; the next tick tries again */ }
}

module.exports = { stepGate, answerRequest, markQueued, settleRequests, realStepCatalog };
