'use strict';

// SC-1070: the whole-site list serves each page as Publish took it, so an
// edit saved but not yet published is not readable by visitors or the site's
// own search.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const supabasePath = require.resolve(path.join(root, 'lib', 'supabase.js'));
const real = require(supabasePath);

let drafts = [];
let snapshots = [];
let snapshotsFail = false;

function fakeSbQuery({ table, query }) {
  if (table === 'pages_t') {
    const pub = drafts.filter((r) => r.is_private === false && r.is_published !== false);
    return { ok: true, status: 200, data: pub };
  }
  if (table === 'published_t') {
    if (snapshotsFail) return { ok: false, status: 500, error: 'boom' };
    const idMatch = /(?:^|&)page_id=eq\.([^&]+)/.exec(query);
    const list = idMatch ? snapshots.filter((s) => String(s.page_id) === decodeURIComponent(idMatch[1])) : snapshots;
    return { ok: true, status: 200, data: list };
  }
  return { ok: true, status: 200, data: [] };
}

require.cache[supabasePath].exports = {
  ...real,
  sbQuery: fakeSbQuery,
  tableConfig: () => ({ ...real.tableConfig(), builderPages: 'pages_t', builderPublishedPages: 'published_t' }),
};
const store = require(path.join(root, 'lib', 'builderPagesStore.js'));
const reader = require(path.join(root, 'lib', 'publishedPageRead.js'));

function draft(id, slug, text) {
  return {
    id, project_id: 'p1', slug, name: `Page ${id}`, is_published: true, is_private: false,
    updated_at: `2026-01-0${id}`, created_at: `2026-01-0${id}`,
    layout_sections: { sections: [{ id: `s${id}`, text }] },
  };
}
function snap(id, slug, text) {
  return { page_id: String(id), payload: { id, slug, name: `Page ${id}`, layoutSections: [{ id: `s${id}`, text }] } };
}
function reset(d, s) { drafts = d; snapshots = s; snapshotsFail = false; }

test('a published page with a later unpublished edit returns the published wording from both routes', async () => {
  reset([draft(1, '', 'home'), draft(2, 'prices', 'NEW PRICE DRAFT')], [snap(2, 'prices', 'old live price')]);
  const list = await reader.listVisitorPagesForProject('p1');
  const one = await reader.getPublishedPage('p1', 'prices');
  const inList = list.data.find((p) => String(p.id) === '2');
  assert.ok(!JSON.stringify(list.data).includes('NEW PRICE DRAFT'), 'draft wording must not be in the list');
  assert.ok(JSON.stringify(inList).includes('old live price'));
  assert.deepEqual(inList, one);
});

test('a page with no snapshot is served from its draft', async () => {
  reset([draft(1, '', 'home')], []);
  const list = await reader.listVisitorPagesForProject('p1');
  assert.equal(list.data.length, 1);
  assert.equal(String(list.data[0].id), '1');
});

test('an unreadable publish table degrades to the drafts, never to no site', async () => {
  reset([draft(1, '', 'home')], [snap(1, '', 'x')]);
  snapshotsFail = true;
  const list = await reader.listVisitorPagesForProject('p1');
  assert.equal(list.ok, true);
  assert.equal(list.data.length, 1);
});

test('a snapshot of an unpublished or private page is not listed', async () => {
  reset([draft(1, '', 'home'), { ...draft(2, 'x', 'hidden'), is_published: false }], [snap(1, '', 'home'), snap(2, 'x', 'hidden')]);
  const list = await reader.listVisitorPagesForProject('p1');
  assert.deepEqual(list.data.map((p) => String(p.id)), ['1']);
});

test('a list that hit the cap says so', async () => {
  const many = Array.from({ length: store.PUBLIC_PAGE_LIST_LIMIT }, (_, i) => draft(i + 10, `p${i}`, 't'));
  reset(many, []);
  const full = await reader.listVisitorPagesForProject('p1');
  assert.equal(full.truncated, true);
  reset([draft(1, '', 'home')], []);
  assert.equal((await reader.listVisitorPagesForProject('p1')).truncated, false);
});

test('publishing still photographs the drafts, and the public list route uses the visitor list', () => {
  const fs = require('node:fs');
  const route = fs.readFileSync(path.join(root, 'routes', 'publicSite.js'), 'utf8');
  assert.match(route, /listVisitorPagesForProject/);
  const publish = fs.readFileSync(path.join(root, 'lib', 'builderPublishStore.js'), 'utf8');
  assert.match(publish, /listPublishedPagesForProject/);
  assert.doesNotMatch(publish, /listVisitorPagesForProject/);
});
