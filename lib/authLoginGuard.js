'use strict';

/**
 * Limits on wrong passwords (SC-1077), for both sign-ins: StarCaster's own
 * and a client site's admin area.
 *
 * Failures are counted per ACCOUNT and per caller ADDRESS in the database
 * (the counter from docs/SQL/public_submit_counts.sql), so the limit holds on
 * Vercel where every server copy has its own memory. After MAX_FAILURES wrong
 * passwords the account is locked for the rest of the window — and while
 * locked, even the RIGHT password is refused, which is the point.
 *
 * Only failures count, so a person who signs in correctly many times is never
 * locked. Checking the lock reads the counter without adding to it.
 *
 * If the database cannot be read, this server copy's own memory is used
 * instead, so a broken counter never opens the door completely.
 * The refusal reads the same whether or not the account exists.
 */

const crypto = require('crypto');

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_ADDRESS = 20;
const TABLE = 'public_submit_counts';

const LOCKED_MESSAGE = `Too many failed sign-in attempts. Please wait ${Math.round(WINDOW_MS / 60000)} minutes and try again.`;

const memory = new Map();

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

function memoryHits(key, now) {
  const row = memory.get(key);
  if (!row || row.expiresAt <= now) return 0;
  return row.hits;
}

function memoryAdd(key, now) {
  const row = memory.get(key);
  if (!row || row.expiresAt <= now) {
    memory.set(key, { hits: 1, expiresAt: now + WINDOW_MS });
    return 1;
  }
  row.hits += 1;
  return row.hits;
}

/** Read one counter without adding to it. Throws if the database cannot say. */
async function readInDatabase(key) {
  const { sbQuery } = require('./supabase');
  const [bucket, subject] = key.split('|');
  const query = `select=hits&bucket=eq.${encodeURIComponent(bucket)}`
    + `&subject=eq.${encodeURIComponent(subject)}`
    + `&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`;
  const result = await sbQuery({ method: 'GET', table: TABLE, query });
  if (!result?.ok) throw new Error(result?.error || 'the counter refused');
  const row = Array.isArray(result.data) ? result.data[0] : null;
  return row ? Number(row.hits) || 0 : 0;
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

function createLoginGuard({ read = readInDatabase, add = addInDatabase, now = () => Date.now(), log = null } = {}) {
  async function hitsOf(key) {
    try {
      return Math.max(await read(key), memoryHits(key, now()));
    } catch (err) {
      console.warn(`[authLoginGuard] could not read a sign-in counter (${err?.message || err}) — using this server's own count`);
      return memoryHits(key, now());
    }
  }

  async function bump(key) {
    memoryAdd(key, now());
    try {
      return await add(key);
    } catch (err) {
      console.warn(`[authLoginGuard] could not count a failed sign-in (${err?.message || err}) — counted in this server's memory only`);
      return memoryHits(key, now());
    }
  }

  return {
    /** `{ locked: true }` when this account or address has used up its wrong passwords. */
    async check({ surface, projectId = '', email, address }) {
      const [account, from] = await Promise.all([
        hitsOf(accountKey(surface, projectId, email)),
        hitsOf(addressKey(surface, address)),
      ]);
      return { locked: account >= MAX_FAILURES || from >= MAX_FAILURES_PER_ADDRESS };
    },

    /** Record one wrong password, against the account and the address. */
    async recordFailure({ surface, projectId = '', email, address, locked = false }) {
      await Promise.all([
        bump(accountKey(surface, projectId, email)),
        bump(addressKey(surface, address)),
      ]);
      console.warn(`[authLoginGuard] failed sign-in (${surface}${projectId ? `, project ${projectId}` : ''}${locked ? ', refused: locked' : ''}) from ${address}`);
      if (log) {
        try { await log({ surface, projectId, address, locked }); } catch { /* telemetry must never break sign-in */ }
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

module.exports = {
  ...guard,
  createLoginGuard,
  LOCKED_MESSAGE,
  MAX_FAILURES,
  MAX_FAILURES_PER_ADDRESS,
  WINDOW_MS,
  resetMemoryForTests,
};
