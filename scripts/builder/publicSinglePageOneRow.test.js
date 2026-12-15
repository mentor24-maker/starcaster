'use strict';

// SC-1043: opening one page reads ONE row of builder_landing_page, with the
// same answer as before about which page an address shows.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const supabasePath = require.resolve(path.join(root, 'lib', 'supabase.js'));
const real = require(supabasePath);

let calls = [];
let rows = [];
let failResolve = false;
let failRead = false;
let unpublishAfterResolve = false;

function fakeSbQuery({ table, query }) {
  calls.push({ table, query });
  if (table !== 'pages_t') return { ok: true, status: 200, data: [] };
  const idMatch = /(?:^|&)id=eq\.([^&]+)/.exec(query);
  if (idMatch) {
    if (unpublishAfterResolve) return { ok: true, status: 200, data: [] };
    if (failRead) return { ok: false, status: 500, error: 'boom' };
    const found = rows.filter((r) => String(r.id) === decodeURIComponent(idMatch[1]) && r.is_private === false && r.is_published !== false);
    return { ok: true, status: 200, data: found };
  }
  if (failResolve) return { ok: false, status: 500, error: 'boom' };
  const pub = rows.filter((r) => r.is_private === false && r.is_published !== false);
  pub.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  return { ok: true, status: 200, data: pub };
}

require.cache[supabasePath].exports = {
  ...real,
  sbQuery: fakeSbQuery,
  tableConfig: () => ({ ...real.tableConfig(), builderPages: 'pages_t' }),
};
const store = require(path.join(root, 'lib', 'builderPagesStore.js'));

function row(id, slug, extra = {}) {
  return { id, project_id: 'p1', slug, name: `Page ${id}`, is_published: true, is_private: false, updated_at: `2026-01-0${id}`, created_at: `2026-01-0${id}`, ...extra };
}
function reset(list) {
  calls = [];
  rows = list;
  failResolve = false;
  failRead = false;
  unpublishAfterResolve = false;
}
const fullReads = () => calls.filter((c) => c.table === 'pages_t' && /select=\*/.test(c.query) && !/(^|&)id=eq\./.test(c.query));

test('home page answers for both "" and "home"', async () => {
  reset([row(1, ''), row(2, 'about')]);
  for (const slug of ['', 'home']) {
    const r = await store.getPublishedPageForProject('p1', slug);
    assert.equal(r.ok, true);
    assert.equal(String(r.data.id), '1');
  }
  assert.equal(fullReads().length, 0, 'never reads the whole site');
});

test('a normal address reads exactly one full row', async () => {
  reset([row(1, ''), row(2, 'about'), row(3, 'contact')]);
  const r = await store.getPublishedPageForProject('p1', 'About');
  assert.equal(String(r.data.id), '2');
  const full = calls.filter((c) => c.table === 'pages_t' && /select=\*/.test(c.query));
  assert.equal(full.length, 1);
  assert.match(full[0].query, /id=eq\.2/);
  assert.match(full[0].query, /project_id=eq\.p1/);
});

test('two pages sharing an address: the newest edit wins', async () => {
  reset([row(1, 'Apparel', { updated_at: '2026-01-01' }), row(2, 'apparel', { updated_at: '2026-02-01' })]);
  const r = await store.getPublishedPageForProject('p1', 'apparel');
  assert.equal(String(r.data.id), '2');
});

test('private and unpublished pages are 404', async () => {
  reset([row(1, ''), row(2, 'secret', { is_private: true }), row(3, 'draft', { is_published: false })]);
  for (const slug of ['secret', 'draft', 'nope']) {
    const r = await store.getPublishedPageForProject('p1', slug);
    assert.equal(r.ok, false, slug);
    assert.equal(r.status, 404, slug);
  }
});

test('a page unpublished between the two reads is a 404, not the page', async () => {
  reset([row(2, 'about')]);
  unpublishAfterResolve = true;
  const r = await store.getPublishedPageForProject('p1', 'about');
  assert.equal(r.ok, false);
  assert.equal(r.status, 404);
});

test('a database error on either read is a failure, never 404', async () => {
  reset([row(1, '')]);
  failResolve = true;
  let r = await store.getPublishedPageForProject('p1', '');
  assert.equal(r.ok, false);
  assert.notEqual(r.status, 404);
  assert.ok(r.status >= 500);

  reset([row(1, '')]);
  failRead = true;
  r = await store.getPublishedPageForProject('p1', '');
  assert.equal(r.ok, false);
  assert.notEqual(r.status, 404);
  assert.ok(r.status >= 500);
});

test('the list and the one-page read return the same page', async () => {
  reset([row(1, ''), row(2, 'about')]);
  const list = await store.listPublishedPagesForProject('p1');
  const one = await store.getPublishedPageForProject('p1', 'about');
  assert.deepEqual(one.data, list.data.find((p) => String(p.id) === '2'));
});
