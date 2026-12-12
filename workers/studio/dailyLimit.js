'use strict';

/**
 * Reel Spinner's daily AI limit as the Studio worker obeys it (SC-968).
 *
 * The three paid passes ask right after the Pause AI switch, and the daemon
 * asks once per tick. At or over the limit the job is PUT BACK, which uses no
 * attempt and marks nothing failed or blocked; it runs by itself after
 * midnight Mountain time, or sooner if the limit is raised. A spend that
 * cannot be read counts as over (spending by mistake is worse than waiting).
 *
 * A catalog with no `getDailySpend` (an older test's stub) has no limit, the
 * way a missing `getStepModes` counts as Auto. The real catalogs all have it.
 */

const store = require('../../lib/videoStudioDailyLimitStore.js');
const rules = require('../../lib/studioDailyLimit.js');

/** Short, so a raised limit takes effect on about the next tick. */
const LIMIT_HOLD_MS = 30 * 1000;
/** The daemon's once-per-tick question is answered from memory this long. */
const TICK_CACHE_MS = 60 * 1000;
const STAGES = ['moments', 'recut', 'youtube_copy', 'broll_label'];

/** The catalog functions a real pass wires in. */
function realLimitCatalog() {
  return { getDailyLimits: store.getLimits, getDailySpend: store.getTodaySpend };
}

async function ask(fn, ...args) {
  try {
    return (await fn(...args)) || { ok: false, error: 'no answer' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** `{ held, unreadable, reason, which, limits, spend, day }`. */
async function dailyLimitState({ scope, catalog, now = Date.now() }) {
  if (!catalog || typeof catalog.getDailySpend !== 'function') return { held: false, unreadable: false, reason: '' };
  const limits = await ask(catalog.getDailyLimits, scope);
  const spend = limits.ok ? await ask(catalog.getDailySpend, scope, { now }) : limits;
  if (!limits.ok || !spend.ok) {
    const why = String((limits.ok ? spend.error : limits.error) || 'no answer');
    return { held: true, unreadable: true, reason: `AI held: today's spend could not be read (${why}), so it counts as over the daily limit and no AI call was made` };
  }
  const which = rules.reached(spend.data, limits.data);
  const said = { limits: limits.data, spend: spend.data, day: spend.data.day, unreadable: false, which };
  if (!which) return { ...said, held: false, reason: '' };
  const unpriced = spend.data.unpricedCalls
    ? `, ${spend.data.unpricedCalls} of them unpriced (${spend.data.unpricedModels.join(', ')})` : '';
  return {
    ...said,
    held: true,
    reason: `AI held: today's AI limit (${rules.limitName(which, limits.data)}) is reached `
      + `(${rules.money(spend.data.spentUsd)} in ${spend.data.calls} call(s)${unpriced}), so this waits until tomorrow`,
  };
}

/**
 * Tell the bus once per Mountain day. The stamp is the queue's own cache; a
 * post that fails is not stamped, so the next ask tries again. An unreadable
 * spend posts nothing: it is not "the limit was hit".
 */
async function announce({ queue, state, scope, post, log = console.log }) {
  if (!state.held || state.unreadable || typeof queue.cacheGet !== 'function') return;
  const key = `studio:daily-limit-posted:${scope && scope.projectId}:${state.day}`;
  if (queue.cacheGet(key)) return;
  const waiting = queue.listJobs({ state: 'pending' }).filter((j) => STAGES.includes(j.stage)).length;
  const message = `Reel Spinner hit today's AI limit (${rules.limitName(state.which, state.limits)}): `
    + `${waiting} job${waiting === 1 ? '' : 's'} waiting until tomorrow.`;
  try {
    const sent = await (post || require('../../lib/miniAiLimit').postBusFor())(message);
    if (sent && sent.ok === false) throw new Error(sent.why || 'the post was refused');
    queue.cacheSet(key, message, { ttlMs: 48 * 60 * 60 * 1000 });
    log(`[studio] posted to the bus: ${message}`);
  } catch (err) {
    log(`[studio] the daily-limit message could not be posted (${err.message}); it will be tried again`);
  }
}

/**
 * Call after `queue.claim` (and after the Pause AI check). Returns `null` when
 * AI may run; otherwise puts the job back and returns `{ jobId, outcome:
 * 'paused', reason }`. Asked fresh every time: this is the check that counts.
 */
async function holdIfOverLimit({ queue, job, owner, scope, catalog, options = {} }) {
  const state = await dailyLimitState({ scope, catalog, now: Date.now() });
  if (!state.held) return null;
  const released = queue.release(job.id, owner, { reason: state.reason, runAfterMs: LIMIT_HOLD_MS });
  await announce({ queue, state, scope, post: options.postBus, log: options.log });
  return { jobId: job.id, outcome: 'paused', jobAction: released ? 'released' : 'not-released', reason: state.reason };
}

/**
 * For the daemon: `() => { paused, reason }`, asked before a paid stage runs so
 * held jobs do not crowd out the free steps.
 */
function dailyLimitGate({ queue, scope, catalog = realLimitCatalog(), post, log = console.log, clock = () => Date.now() }) {
  let last = null;
  return async () => {
    const now = clock();
    if (!last || now - last.at >= TICK_CACHE_MS || rules.mountainDay(now).day !== last.day) {
      const state = await dailyLimitState({ scope, catalog, now });
      if (!last || last.state.held !== state.held) log(`[studio] daily AI limit: ${state.held ? state.reason : 'under the limit'}`);
      last = { at: now, day: rules.mountainDay(now).day, state };
    }
    await announce({ queue, state: last.state, scope, post, log });
    return { paused: last.state.held, reason: last.state.reason };
  };
}

module.exports = { dailyLimitState, holdIfOverLimit, dailyLimitGate, announce, realLimitCatalog, LIMIT_HOLD_MS, TICK_CACHE_MS };
