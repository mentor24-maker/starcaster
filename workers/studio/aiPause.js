'use strict';

/**
 * Reel Spinner's Pause AI switch, as the Studio worker reads it (SC-965).
 *
 * The four paid passes (moments scoring, re-cut, YouTube text, cutaway names) call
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
  // A put-back that does not take (the lease moved) is REPORTED, never turned
  // into queue.fail: that would burn an attempt for nothing but a pause.
  const released = queue.release(job.id, owner, { reason: state.reason, runAfterMs: PAUSE_HOLD_MS });
  return { jobId: job.id, outcome: 'paused', jobAction: released ? 'released' : 'not-released', reason: state.reason };
}

/** The four stages that make an AI call. Everything else is free. */
const PAID_STAGES = ['moments', 'recut', 'youtube_copy', 'broll_label'];

const WAITING_EVERY_MS = 60 * 1000;
let lastReported = { at: 0, count: null };

/** Test hook. */
function resetWaiting() { lastReported = { at: 0, count: null }; }

/**
 * Best effort: tell the screen how many jobs the switch is holding. Counts ALL
 * paid stages every time (so one stage never overwrites another's number) and
 * is throttled: it is written at most once a minute.
 */
async function reportWaiting({ queue, stages = PAID_STAGES, scope, options = {}, now = Date.now() }) {
  try {
    const record = options.recordWaiting || store.recordWaiting;
    const count = queue.listJobs({ state: 'pending' }).filter((j) => stages.includes(j.stage)).length;
    if (now - lastReported.at < WAITING_EVERY_MS) return;
    lastReported = { at: now, count };
    await record(count, scope);
  } catch { /* the screen's count is a courtesy */ }
}

/**
 * For the daemon: asked ONCE per tick, before a paid stage is run. Paused, the
 * tick skips every paid stage, so a backlog of held jobs cannot crowd out the
 * free steps or be re-claimed in a loop.
 */
async function paidStagesHeld({ queue, scope, options = {} }) {
  const state = await aiPauseState({ scope, read: options.readAiPause || store.getAiPause, log: options.log || console.log });
  if (state.paused) await reportWaiting({ queue, scope, options });
  return state;
}

module.exports = { aiPauseState, holdIfPaused, reportWaiting, paidStagesHeld, resetSeen, resetWaiting, PAID_STAGES, PAUSE_HOLD_MS };
