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
  };
}

/**
 * @returns {Promise<{ manual: boolean, unreadable: string, requests: Map<string, string> }>}
 *   `requests` maps a lower-cased subject id to when it was asked for.
 */
async function stepGate({ step, scope, catalog }) {
  const none = { manual: false, unreadable: '', requests: new Map() };
  if (!catalog || typeof catalog.getStepModes !== 'function') return none;
  let modes;
  try {
    modes = await catalog.getStepModes(scope);
  } catch (err) {
    modes = { ok: false, error: err.message };
  }
  if (!modes || !modes.ok) {
    return { manual: true, unreadable: `the ${step} mode could not be read (${(modes && modes.error) || 'no answer'}), so it counts as Manual`, requests: new Map() };
  }
  if (modes.data[step] !== 'manual') return none;
  let asked;
  try {
    asked = await catalog.listStepRequests(step, scope);
  } catch (err) {
    asked = { ok: false, error: err.message };
  }
  if (!asked || !asked.ok) {
    return { manual: true, unreadable: `the ${step} button presses could not be read (${(asked && asked.error) || 'no answer'})`, requests: new Map() };
  }
  const requests = new Map();
  for (const r of asked.data) requests.set(String(r.subjectId).toLowerCase(), r.requestedAt);
  return { manual: true, unreadable: '', requests };
}

/** Delete an answered request. Best effort: a request left behind only re-queues the same live job. */
async function answerRequest({ step, subjectId, scope, catalog }) {
  if (!catalog || typeof catalog.clearStepRequest !== 'function') return;
  try { await catalog.clearStepRequest({ step, subjectId }, scope); } catch { /* see above */ }
}

module.exports = { stepGate, answerRequest, realStepCatalog };
