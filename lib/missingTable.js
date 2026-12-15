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
  return text.includes('could not find the table') || /relation ".*" does not exist/.test(text);
}

module.exports = { isMissingTable };
