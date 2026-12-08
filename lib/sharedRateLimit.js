'use strict';

/**
 * Speed limits counted in the database (SC-963), so they hold on Vercel, where
 * every server copy has its own memory (lib/rateLimiter.js) and loses it on a
 * cold start. Budgets still live in one place: LIMITS in lib/rateLimiter.js.
 * The table and the one-step counting function are
 * docs/SQL/public_submit_counts.sql.
 *
 * If the count cannot be taken (database down, or the SQL not run yet) the
 * answer is "allowed": a client's real customer must never lose a message
 * because the counter is broken. A caller that had an in-memory limit before
 * passes `memoryFallback` to keep it for that case.
 */

const crypto = require('crypto');
const { LIMITS, allowQuietly } = require('./rateLimiter');

async function countInDatabase(bucket, subject, windowSeconds) {
  // Required at call time, so the node suite can swap the database per test.
  const { sbQuery } = require('./supabase');
  const result = await sbQuery({
    method: 'POST',
    table: 'rpc/count_public_submit',
    body: { p_bucket: bucket, p_subject: subject, p_window_seconds: windowSeconds },
  });
  if (!result?.ok) throw new Error(result?.error || 'the counter refused');
  if (!Number.isInteger(result.data)) throw new Error('the counter returned no number');
  return result.data;
}

/**
 * @param {{ count?: (bucket: string, subject: string, windowSeconds: number) => Promise<number> }} [store]
 */
function createSharedLimiter({ count = countInDatabase } = {}) {
  /** Count one use of `limitKey` by `subject`; false means over the limit. */
  return async function allowShared(limitKey, subject, { memoryFallback = false } = {}) {
    const config = LIMITS[limitKey];
    if (!config) {
      console.warn(`[sharedRateLimit] Unknown limit key: "${limitKey}" — allowed through`);
      return true;
    }
    // Hashed: the table never holds a visitor's address or email as text.
    const hashed = crypto.createHash('sha256').update(String(subject || 'unknown')).digest('hex');
    let hits;
    try {
      hits = await count(limitKey, hashed, Math.ceil(config.windowMs / 1000));
    } catch (err) {
      console.warn(`[sharedRateLimit] ${limitKey} could not be counted (${err?.message || err}) — ${memoryFallback ? 'using this server\'s own count' : 'allowed through'}`);
      return memoryFallback ? allowQuietly(limitKey, subject) : true;
    }
    if (hits > config.max) {
      console.warn(`[sharedRateLimit] ${limitKey} — limit hit (${hits}/${config.max})`);
      return false;
    }
    return true;
  };
}

module.exports = { allowShared: createSharedLimiter(), createSharedLimiter };
