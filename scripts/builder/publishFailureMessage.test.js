'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * SC-1038: a failed publish write used to answer "Run the setup SQL" for EVERY
 * failure, so a timeout, a 5xx or Supabase out of disk IO read as a missing
 * table. These drive the real `publishPages` with the database stubbed.
 */

const root = path.join(__dirname, '..', '..');
const resolve = (rel) => require.resolve(path.join(root, rel));

function stub(rel, exports) {
  const file = resolve(rel);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

function load(upsertAnswer) {
  delete require.cache[resolve('lib/builderPublishStore.js')];
  stub('lib/supabase.js', {
    tableConfig: () => ({ builderPublishedPages: 'builder_published_pages' }),
    sbQuery: async ({ method }) => (method === 'POST' ? upsertAnswer : { ok: true, status: 200, data: [] }),
  });
  stub('lib/projectScope.js', { scopedInsertRow: async (_t, row) => row });
  stub('lib/builderPagesStore.js', {
    listPublishedPagesForProject: async () => ({
      ok: true,
      status: 200,
      data: [{ id: 1, slug: 'home', updatedAt: '2026-12-01T00:00:00Z' }],
    }),
  });
  return require(resolve('lib/builderPublishStore.js'));
}

test('a confirmed missing table keeps the setup-SQL message and code', async () => {
  const { publishPages } = load({ ok: false, status: 404, error: 'x', raw: { code: 'PGRST205' } });
  const res = await publishPages('p1');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'PUBLISH_TABLE_MISSING');
  assert.match(res.error, /develop_builder_published_pages_setup\.sql/);
});

test('a 503 outage names the status and the database error, not the SQL file', async () => {
  const { publishPages } = load({
    ok: false,
    status: 503,
    error: 'Could not query the database for the schema cache',
    raw: { code: 'PGRST002' },
  });
  const res = await publishPages('p1');
  assert.equal(res.code, 'PUBLISH_WRITE_FAILED');
  assert.equal(res.status, 503);
  assert.match(res.error, /503/);
  assert.match(res.error, /Could not query the database for the schema cache/);
  assert.doesNotMatch(res.error, /\.sql/);
});

test('a timeout (no raw body) is a write failure with a non-zero status', async () => {
  for (const status of [504, 0]) {
    const { publishPages } = load({ ok: false, status, error: 'Could not reach Supabase: timed out' });
    const res = await publishPages('p1');
    assert.equal(res.code, 'PUBLISH_WRITE_FAILED');
    assert.ok(res.status > 0, 'status must not be flattened to zero');
    assert.doesNotMatch(res.error, /\.sql/);
    assert.match(res.error, /timed out/);
  }
});
