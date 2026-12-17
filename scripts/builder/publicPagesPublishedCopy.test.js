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
let failPagesAtOffset = -1;

function fakeSbQuery({ table, query }) {
  if (table === 'pages_t') {
    const pub = drafts.filter((r) => r.is_private === false && r.is_published !== false);
    const lim = /(?:^|&)limit=(\d+)/.exec(query);
    const off = /(?:^|&)offset=(\d+)/.exec(query);
    const start = off ? Number(off[1]) : 0;
    if (start === failPagesAtOffset) return { ok: false, status: 500, error: 'boom' };
    return { ok: true, status: 200, data: lim ? pub.slice(start, start + Number(lim[1])) : pub };
  }
  if (table === 'published_t') {
    if (snapshotsFail) return { ok: false, status: 500, error: 'boom' };
    const idMatch = /(?:^|&)page_id=eq\.([^&]+)/.exec(query);
    const inMatch = /(?:^|&)page_id=in\.\(([^)]*)\)/.exec(query);
    const lim = /(?:^|&)limit=(\d+)/.exec(query);
    let list = snapshots;
    if (idMatch) list = snapshots.filter((s) => String(s.page_id) === decodeURIComponent(idMatch[1]));
    else if (inMatch) {
      const want = inMatch[1].split(',').map(decodeURIComponent);
      list = snapshots.filter((s) => want.includes(String(s.page_id)));
    }
    if (lim) list = list.slice(0, Number(lim[1]));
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

test('a page renamed since Publish keeps its current address in the list', async () => {
  reset([draft(2, 'new-prices', 'draft')], [snap(2, 'prices', 'old live price')]);
  const list = await reader.listVisitorPagesForProject('p1');
  const one = await reader.getPublishedPage('p1', 'new-prices');
  assert.ok(one, 'the single route resolves the new address');
  assert.equal(list.data[0].slug, 'new-prices');
  assert.ok(JSON.stringify(list.data[0]).includes('old live price'));
});

test('a published copy past 400 other copies still wins over the draft', async () => {
  const others = Array.from({ length: 500 }, (_, i) => snap(1000 + i, `o${i}`, 'other'));
  reset([draft(2, 'prices', 'NEW PRICE DRAFT')], [...others, snap(2, 'prices', 'old live price')]);
  const list = await reader.listVisitorPagesForProject('p1');
  assert.ok(!JSON.stringify(list.data).includes('NEW PRICE DRAFT'));
  assert.ok(JSON.stringify(list.data).includes('old live price'));
});

test('a snapshot of an unpublished or private page is not listed', async () => {
  reset([draft(1, '', 'home'), { ...draft(2, 'x', 'hidden'), is_published: false }], [snap(1, '', 'home'), snap(2, 'x', 'hidden')]);
  const list = await reader.listVisitorPagesForProject('p1');
  assert.deepEqual(list.data.map((p) => String(p.id)), ['1']);
});

test('a site with more pages than one batch still lists every page (SC-1108)', async () => {
  const many = Array.from({ length: 250 }, (_, i) => draft(i + 10, `p${i}`, 't'));
  reset(many, []);
  const full = await reader.listVisitorPagesForProject('p1');
  assert.equal(full.data.length, 250);
  assert.equal(full.truncated, false);
  assert.ok(full.data.some((p) => p.slug === 'p0'), 'the oldest page is listed');
});

test('the oldest page of a 250-page site is addressed, mapped and publishable (SC-1108)', async () => {
  const many = Array.from({ length: 250 }, (_, i) => draft(i + 10, `p${i}`, 't'));
  reset(many, []);
  assert.equal(await store.resolvePublicPageIdForSlug('p1', 'p249'), '259');
  assert.equal((await store.listPublicPageAddressesForProject('p1')).data.length, 250);
  assert.equal((await store.listPublishedPagesForProject('p1')).data.length, 250);
});

test('a batch that fails fails the whole list, never a half list (SC-1108)', async () => {
  reset(Array.from({ length: 250 }, (_, i) => draft(i + 10, `p${i}`, 't')), []);
  failPagesAtOffset = 200;
  const list = await store.listPublishedPagesForProject('p1');
  assert.equal(list.ok, false);
  assert.equal(await store.resolvePublicPageIdForSlug('p1', 'p0'), null);
  failPagesAtOffset = -1;
});

test('publishing still photographs the drafts, and the public list route uses the visitor list', () => {
  const fs = require('node:fs');
  const route = fs.readFileSync(path.join(root, 'routes', 'publicSite.js'), 'utf8');
  assert.match(route, /listVisitorPagesForProject/);
  const publish = fs.readFileSync(path.join(root, 'lib', 'builderPublishStore.js'), 'utf8');
  assert.match(publish, /listPublishedPagesForProject/);
  assert.doesNotMatch(publish, /listVisitorPagesForProject/);
});
