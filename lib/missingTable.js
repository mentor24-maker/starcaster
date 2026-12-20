'use strict';

/**
 * Did the database say a TABLE does not exist?
 *
 * ONLY a confirmed absence counts: PostgREST PGRST205 / "Could not find the
 * table", or Postgres 42P01 / `relation "x" does not exist`. It used to also
 * match any message containing "relation", "does not exist" or "schema cache",
 * which includes PGRST002 ("Could not query the database for the schema
 * cache") -- a passing hiccup during a restart or overload. That was cached as
 * "table missing" for the life of the server and every later write went to
 * data/blog_posts.json, which is read-only on Vercel (landmine 6), while the
 * route answered 201 (SC-1022, landmine 15). A column that does not exist is
 * not a missing table either.
 *
 * `err` is the store's error text, `raw` the parsed body `sbQuery` returns.
 */
function isMissingTable(err, raw) {
  const code = String(raw?.code || '');
  if (code === 'PGRST205' || code === '42P01') return true;
  const text = String(err || '').toLowerCase();
  // `column "x" of relation "t" does not exist` names a relation too, but it is a missing COLUMN.
  if (/\bcolumn "[^"]*" (of|does not)/.test(text)) return false;
  return text.includes('could not find the table') || /relation ".*" does not exist/.test(text);
}

/**
 * A write the database refused, or could not be asked. A store throws this
 * instead of answering with the caller's own input or writing the local
 * data/*.json file (which Vercel silently drops, landmine 6). The route turns
 * it into an error answer; a caller that must not stop on it treats it as
 * "this one failed".
 */
class StoreWriteError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'StoreWriteError';
    this.status = status;
  }
}

/** Throw the StoreWriteError for a refused write. `what` names the thing being saved. */
function refuseWrite(result, what) {
  const missing = isMissingTable(result?.error, result?.raw);
  const status = missing || [502, 503, 504].includes(Number(result?.status)) ? 503 : 500;
  const why = missing
    ? 'its table is not set up in the database'
    : String(result?.error || 'the database refused the request');
  throw new StoreWriteError(`${what} was not saved: ${why}`, status);
}

/**
 * The shared "is the database the place to ask?" test. With a database
 * configured the answer is yes, always, unless the probe CONFIRMED the table
 * is absent; that one verdict is remembered, any other refusal is not.
 */
async function tableUsable({ configured, table, probe, cache }) {
  if (!configured || !table) return false;
  if (cache.has(table)) return cache.get(table);
  const result = await probe();
  if (result.ok) { cache.set(table, true); return true; }
  if (isMissingTable(result.error, result.raw)) { cache.set(table, false); return false; }
  return true;
}

/**
 * The local data/*.json file is for a machine with NO database configured.
 * Call this before a write falls through to it: with a database configured
 * (and the table confirmed absent) the write fails and says so.
 */
function requireNoDatabase(configured, what) {
  if (configured) {
    throw new StoreWriteError(`${what} was not saved: its table is not set up in the database`, 503);
  }
}

module.exports = { isMissingTable, StoreWriteError, refuseWrite, tableUsable, requireNoDatabase };
