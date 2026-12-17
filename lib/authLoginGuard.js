'use strict';

/**
 * Limits on wrong passwords (SC-1077), for both sign-ins: StarCaster's own
 * and a client site's admin area.
 *
 * Every try is COUNTED FIRST, per ACCOUNT and per caller ADDRESS, in one atomic
 * step in the database (the counter from docs/SQL/public_submit_counts.sql),
 * and refused when the number that comes back is over the limit. Judging by
 * the returned number is what stops guesses sent all at once: each one gets
 * its own number, so only the first few get a password check. The counter is
 * in the database, so the limit holds on Vercel where every server copy has
 * its own memory.
 *
 * A correct password clears the account's count and takes the address's try
 * back, so a person who signs in correctly many times is never locked. A try
 * that turns out not to be a wrong password (the account lookup failed) is
 * taken back as well, so a database hiccup never locks anyone.
 *
 * This server copy's own memory is used ONLY when the database cannot count,
 * and it is capped in size. The refusal reads the same whether or not the
 * account exists.
 */

const crypto = require('crypto');

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_ADDRESS = 20;
const TABLE = 'public_submit_counts';

const LOCKED_MESSAGE = `Too many failed sign-in attempts. Please wait up to ${Math.round(WINDOW_MS / 60000)} minutes and try again.`;

const memory = new Map();
const MEMORY_MAX_ENTRIES = 2000;

function hash(value) {
  return crypto.createHash('sha256').update(String(value || 'unknown')).digest('hex');
}

function accountKey(surface, projectId, email) {
  return `${surface}.account`
    + `|${hash(`${String(projectId || '')}\n${String(email || '').trim().toLowerCase()}`)}`;
}

function addressKey(surface, address) {
  return `${surface}.address|${hash(address)}`;
}

function memoryAdd(key, now) {
  const row = memory.get(key);
  if (!row || row.expiresAt <= now) {
    memory.delete(key);
    if (memory.size >= MEMORY_MAX_ENTRIES) {
      for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
      // Still full of live entries: drop the oldest (a Map keeps insertion order).
      while (memory.size >= MEMORY_MAX_ENTRIES) memory.delete(memory.keys().next().value);
    }
    memory.set(key, { hits: 1, expiresAt: now + WINDOW_MS });
    return 1;
  }
  row.hits += 1;
  return row.hits;
}

function memoryRefund(key) {
  const row = memory.get(key);
  if (row && row.hits > 0) row.hits -= 1;
}

/** Add one failure to a counter. Throws if the database cannot count. */
async function addInDatabase(key) {
  const { sbQuery } = require('./supabase');
  const [bucket, subject] = key.split('|');
  const result = await sbQuery({
    method: 'POST',
    table: 'rpc/count_public_submit',
    body: { p_bucket: bucket, p_subject: subject, p_window_seconds: Math.ceil(WINDOW_MS / 1000) },
  });
  if (!result?.ok || !Number.isInteger(result.data)) throw new Error(result?.error || 'the counter refused');
  return result.data;
}

/** Forget a counter (the right password was given). Throws if the database cannot. */
async function clearInDatabase(key) {
  const { sbQuery } = require('./supabase');
  const [bucket, subject] = key.split('|');
  const query = `bucket=eq.${encodeURIComponent(bucket)}&subject=eq.${encodeURIComponent(subject)}`;
  const result = await sbQuery({ method: 'DELETE', table: TABLE, query });
  if (!result?.ok) throw new Error(result?.error || 'the counter refused');
}

/**
 * Take back one count, only if nobody has counted since (compare-and-set), so
 * it can never undo someone else's failure. Throws if the database cannot.
 */
async function refundInDatabase(key, expected) {
  const { sbQuery } = require('./supabase');
  const [bucket, subject] = key.split('|');
  const query = `bucket=eq.${encodeURIComponent(bucket)}&subject=eq.${encodeURIComponent(subject)}&hits=eq.${Number(expected)}`;
  const result = await sbQuery({ method: 'PATCH', table: TABLE, query, body: { hits: Math.max(0, Number(expected) - 1) } });
  if (!result?.ok) throw new Error(result?.error || 'the counter refused');
}

function createLoginGuard({
  add = addInDatabase, clear = clearInDatabase, refund = refundInDatabase,
  now = () => Date.now(), log = null,
} = {}) {
  /** Count one try and return the number. The database decides; memory only if it cannot. */
  async function bump(key) {
    try {
      return await add(key);
    } catch (err) {
      console.warn(`[authLoginGuard] could not count a sign-in try (${err?.message || err}) — counted in this server's memory only`);
      return memoryAdd(key, now());
    }
  }

  async function takeBack(key, count) {
    memoryRefund(key);
    try { await refund(key, count); } catch (err) {
      console.warn(`[authLoginGuard] could not take back a sign-in count (${err?.message || err})`);
    }
  }

  return {
    /**
     * Count this try FIRST, for the account and the address, and refuse when
     * the number that comes back is over the limit. Returns
     * `{ locked, count, addressCount, firstRefusal }`; pass it back to
     * `recordSuccess` / `refundAttempt`. `firstRefusal` is true once per
     * window, so a script hammering a locked account is logged once.
     */
    async beginAttempt({ surface, projectId = '', email, address }) {
      const [count, addressCount] = await Promise.all([
        bump(accountKey(surface, projectId, email)),
        bump(addressKey(surface, address)),
      ]);
      const accountLocked = count > MAX_FAILURES;
      const addressLocked = addressCount > MAX_FAILURES_PER_ADDRESS;
      return {
        locked: accountLocked || addressLocked,
        count,
        addressCount,
        firstRefusal: count === MAX_FAILURES + 1 || addressCount === MAX_FAILURES_PER_ADDRESS + 1,
      };
    },

    /** The right password was given: the account's count starts over and the address's try is taken back. */
    async recordSuccess({ surface, projectId = '', email, address }, begun = {}) {
      const key = accountKey(surface, projectId, email);
      memory.delete(key);
      try { await clear(key); } catch (err) {
        console.warn(`[authLoginGuard] could not reset a sign-in counter (${err?.message || err})`);
      }
      if (Number.isInteger(begun.addressCount)) await takeBack(addressKey(surface, address), begun.addressCount);
    },

    /** The try was not a wrong password (the lookup itself failed): do not hold it against the account or address. */
    async refundAttempt({ surface, projectId = '', email, address }, begun = {}) {
      await Promise.all([
        takeBack(accountKey(surface, projectId, email), begun.count),
        takeBack(addressKey(surface, address), begun.addressCount),
      ]);
    },

    /** Log one wrong (or first-refused) password. The counting already happened in beginAttempt. */
    async recordFailure({ surface, projectId = '', address, locked = false }) {
      // Only a short fingerprint of the address is logged; the counter table keeps a full hash.
      const who = hash(address).slice(0, 12);
      console.warn(`[authLoginGuard] failed sign-in (${surface}${projectId ? `, project ${projectId}` : ''}${locked ? ', refused: locked' : ''}) from ${who}`);
      if (log) {
        try { await log({ surface, projectId, address: who, locked }); } catch { /* telemetry must never break sign-in */ }
      }
    },
  };
}

/** Writes to Observe's usage log, where Dane already looks. */
async function logToObserve({ surface, projectId, address, locked }) {
  const { logUsage } = require('./observeStore');
  await logUsage(
    'auth',
    locked ? 'sign_in_refused_locked' : 'sign_in_failed',
    1,
    projectId ? { projectId } : null,
    { surface, address }
  );
}

const guard = createLoginGuard({ log: logToObserve });

function resetMemoryForTests() { memory.clear(); }
function memorySizeForTests() { return memory.size; }

module.exports = {
  ...guard,
  createLoginGuard,
  LOCKED_MESSAGE,
  MAX_FAILURES,
  MAX_FAILURES_PER_ADDRESS,
  WINDOW_MS,
  resetMemoryForTests,
  memorySizeForTests,
  MEMORY_MAX_ENTRIES,
};
