'use strict';

/**
 * A daily ceiling on AI calls, per project (SC-1068).
 *
 * Every AI feature goes through the door in lib/aiClient.js, and until now the
 * door had no limit of its own: the hourly spend alarm reports a runaway but
 * stops nothing, and the per-route rate limits are held in memory per server
 * copy. This is the backstop that covers every AI route at once. A project that
 * has made `cap` calls since 00:00 UTC (the day the bill uses) is refused the
 * next one, with a sentence naming the cap, and the bus hears about it once.
 *
 * Counted from the meter table the door already writes (`observe_usage_logs`,
 * one `llm_tokens` row per call), so every server copy sees the same number.
 * To keep the door cheap it reads that count at most once a minute per project
 * and adds this copy's own calls in between.
 *
 * When the count cannot be read it goes on with this server copy's own count:
 * it still refuses once that count is at the cap, and otherwise lets the call
 * through (refusing every AI call during a database blip would stop all work;
 * the rate limits and the spend alarm still stand). It says so in the log and
 * asks again after 10 seconds, not on every call.
 *
 * The "once a day" team-chat notice is remembered per server copy, so two warm
 * copies can each post it.
 *
 * Calls with no project (the platform's own jobs) are not capped here.
 * `AI_DAILY_CALLS_PER_PROJECT` changes the number; `0` or `off` turns it off.
 */

const DEFAULT_CAP = 500;
const RECHECK_MS = 60 * 1000;
const UNREAD_RETRY_MS = 10 * 1000; // after a failed count, ask again in 10 seconds

function capFromEnv(env = process.env) {
  const raw = String(env.AI_DAILY_CALLS_PER_PROJECT ?? '').trim().toLowerCase();
  if (!raw) return DEFAULT_CAP;
  if (raw === 'off' || raw === '0') return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_CAP;
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function startOfUtcDay(ms) {
  return `${utcDay(ms)}T00:00:00.000Z`;
}

/** The sentence a refused caller reads. */
function capSentence(cap) {
  return `This project has reached its daily limit of ${cap} AI requests. The count starts again at 00:00 UTC (5 or 6 PM Mountain time the evening before). `
    + 'If you need more today, ask the StarCaster team to raise the limit.';
}

/**
 * A counter. `countToday(projectId, sinceIso, stopAt)` reads how many AI calls the
 * project has logged since `sinceIso` (it may stop counting at `stopAt`).
 * All of it is injectable so a test never touches a database.
 */
function createDailyCap({ countToday, postBus, now = () => Date.now(), env = process.env, warn = console.warn } = {}) {
  const projects = new Map(); // projectId -> { day, base, local, readAt }
  const announced = new Set(); // `${projectId}:${day}`

  async function check(scope, feature) {
    const cap = capFromEnv(env);
    const projectId = String(scope?.projectId || scope?.project_id || '').trim();
    if (!cap || !projectId) return { allowed: true, cap, used: 0 };

    const t = now();
    const day = utcDay(t);
    let state = projects.get(projectId);
    if (!state || state.day !== day) {
      state = { day, base: 0, local: 0, readAt: 0, pending: null, unread: false };
      projects.set(projectId, state);
    }
    if (t - state.readAt >= RECHECK_MS) {
      // One read per project at a time: calls arriving while it is out wait for
      // the same answer, so a burst cannot each reset the count to zero.
      if (!state.pending) {
        const startLocal = state.local;
        state.pending = (async () => {
          let read;
          try {
            read = await countToday(projectId, startOfUtcDay(t), cap + 1);
          } catch (err) {
            read = { ok: false, error: err && err.message };
          }
          if (read && read.ok) {
            state.base = Number(read.count) || 0;
            state.local = Math.max(0, state.local - startLocal); // keep calls counted while reading
            state.readAt = t;
            state.unread = false;
          } else {
            warn(`[AI daily cap] could not count today's AI calls for ${projectId} (${(read && read.error) || 'no answer'}); using this server's own count`);
            state.unread = true;
            state.readAt = t - RECHECK_MS + UNREAD_RETRY_MS; // try again shortly, not on every call
          }
        })().finally(() => { state.pending = null; });
      }
      await state.pending;
    }

    const used = state.base + state.local;
    if (used >= cap) {
      const key = `${projectId}:${day}`;
      if (!announced.has(key) && typeof postBus === 'function') {
        announced.add(key);
        try {
          const sent = await postBus(`[Starcaster AI daily limit] Project ${projectId} reached its limit of ${cap} AI requests for ${day} (UTC). `
            + `Further AI requests from it are refused until 00:00 UTC. The request that hit it was "${feature || 'unknown'}". `
            + 'If this is normal heavy use, raise AI_DAILY_CALLS_PER_PROJECT; if not, look for a loop or a script.');
          // The real posters return { ok:false, why } rather than throwing.
          if (sent && sent.ok === false) {
            announced.delete(key);
            warn('[AI daily cap] the bus notice was not delivered:', sent.why || 'no reason given');
          }
        } catch (err) {
          announced.delete(key); // not delivered: try again on the next refusal
          warn('[AI daily cap] the bus notice was not delivered:', err && err.message);
        }
      }
      return { allowed: false, cap, used, error: capSentence(cap) };
    }
    state.local += 1; // this call counts, whether or not a provider then answers
    return { allowed: true, cap, used: used + 1, ...(state.unread ? { unread: true } : {}) };
  }

  return { check, _reset: () => { projects.clear(); announced.clear(); } };
}

/** The real count: this project's `llm_tokens` rows since `sinceIso`, read no further than `stopAt`. */
async function countFromMeter(projectId, sinceIso) {
  const { sbQuery, tableConfig } = require('./supabase');
  // The database counts (Prefer: count=exact); fetching rows would stop at the
  // ~1000 a request returns and a cap above that would never trip.
  const query = `select=id&project_id=eq.${encodeURIComponent(projectId)}`
    + `&usage_type=eq.llm_tokens&created_at=gte.${encodeURIComponent(sinceIso)}&limit=1`;
  const { ok, data, error, count } = await sbQuery({ method: 'GET', table: tableConfig().observeUsageLogs, query, schema: 'public', headers: { Prefer: 'count=exact' } });
  if (!ok) return { ok: false, error: error?.message || String(error) };
  if (!Number.isInteger(count)) return { ok: false, error: 'the database did not say how many calls there were' };
  return { ok: true, count };
}

module.exports = { createDailyCap, countFromMeter, capFromEnv, capSentence, DEFAULT_CAP, RECHECK_MS, UNREAD_RETRY_MS };
