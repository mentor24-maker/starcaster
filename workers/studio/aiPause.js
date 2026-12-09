'use strict';

/**
 * Reel Spinner's Pause AI switch, as the Studio worker reads it (SC-965).
 *
 * The three paid passes (moments scoring, re-cut, YouTube text) call
 * `holdIfPaused` right after claiming a job. Paused, the job is PUT BACK
 * (`queue.release`), which counts no attempt and marks nothing failed or
 * blocked, with a short hold so the next tick after the switch is turned off
 * picks it up. No AI call is made.
 *
 * The switch is read from the database on every claim. If it cannot be read
 * (database down, or docs/SQL/video_studio_ai_pause.sql never run) that counts
 * as PAUSED: spending by mistake is worse than waiting.
 */

const store = require('../../lib/videoStudioAiPauseStore.js');

/** Short, so unpausing takes effect on about the next tick. */
const PAUSE_HOLD_MS = 30 * 1000;

function text(v) { return String(v == null ? '' : v).trim(); }

let lastSeen = null;

/** One log line when the switch changes (and the first time it is seen). */
function noteChange(state, log) {
  if (lastSeen === state) return;
  lastSeen = state;
  log(`[studio] Pause AI switch: ${state}`);
}

/** Test hook: forget what was last logged. */
function resetSeen() { lastSeen = null; }

/**
 * `{ paused, unreadable, reason }`. `read` is `(scope) => envelope`, injectable.
 */
async function aiPauseState({ scope, read = store.getAiPause, log = console.log } = {}) {
  let res;
  try {
    res = scope && scope.projectId
      ? await read(scope)
      : { ok: false, error: 'STUDIO_PROJECT_ID is not set, so there is no project to read the switch for' };
  } catch (err) {
    res = { ok: false, error: err.message };
  }
  if (!res || !res.ok) {
    const why = text(res && res.error) || 'no answer';
    noteChange('UNREADABLE (treated as paused)', log);
    return { paused: true, unreadable: true, reason: `AI paused: the Pause AI switch could not be read (${why}), so no AI call was made` };
  }
  if (res.data && res.data.paused === true) {
    noteChange('paused', log);
    return { paused: true, unreadable: false, reason: 'AI paused: the Pause AI switch is on, so this job is waiting' };
  }
  noteChange('running', log);
  return { paused: false, unreadable: false, reason: '' };
}

/**
 * Call after `queue.claim`. Returns `null` when AI may run; otherwise puts the
 * job back and returns `{ jobId, outcome: 'paused', reason }`.
 */
async function holdIfPaused({ queue, job, owner, scope, options = {} }) {
  const state = await aiPauseState({ scope, read: options.readAiPause || store.getAiPause, log: options.log || console.log });
  if (!state.paused) return null;
  const released = queue.release(job.id, owner, { reason: state.reason, runAfterMs: PAUSE_HOLD_MS });
  if (!released) queue.fail(job.id, owner, state.reason);
  return { jobId: job.id, outcome: 'paused', jobAction: released ? 'released' : 'failed', reason: state.reason };
}

/** Best effort: tell the screen how many jobs the switch is holding. */
async function reportWaiting({ queue, stages, scope, options = {} }) {
  try {
    const record = options.recordWaiting || store.recordWaiting;
    const count = queue.listJobs({ state: 'pending' }).filter((j) => stages.includes(j.stage)).length;
    await record(count, scope);
  } catch { /* the screen's count is a courtesy */ }
}

module.exports = { aiPauseState, holdIfPaused, reportWaiting, resetSeen, PAUSE_HOLD_MS };
