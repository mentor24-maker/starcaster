'use strict';

// SC-1044: sitemap.xml reads addresses and dates, not every page in full, and
// the file it produces is the same as it was.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const supabasePath = require.resolve(path.join(root, 'lib', 'supabase.js'));
const real = require(supabasePath);

let calls = [];
let rows = [];
let fail = false;

function fakeSbQuery({ table, query }) {
  calls.push({ table, query });
  if (table !== 'pages_t') return { ok: true, status: 200, data: [] };
  if (fail) return { ok: false, status: 500, error: 'boom' };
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
const crawl = require(path.join(root, 'lib', 'publicSiteCrawlFiles.js'));

const PROJECT = { id: 'p1', name: 'Wave', domain: 'wavecenter.com' };
const EVENT_SECTIONS = { sections: [{ id: 's1', modules: [{ id: 'm1', type: 'event-detail', column: 'main', settings: {} }] }] };

function row(id, slug, extra = {}) {
  return { id, project_id: 'p1', slug, name: `Page ${id}`, is_published: true, is_private: false, updated_at: `2026-01-0${id}`, created_at: `2026-01-0${id}`, ...extra };
}

test('the sitemap route no longer reads the full page list', () => {
  const src = fs.readFileSync(path.join(root, 'routes', 'publicSitePages.js'), 'utf8');
  const start = src.indexOf("X-Site-Handler', 'crawl-file'");
  assert.ok(start > 0, 'crawl-file block found');
  const crawlBlock = src.slice(start, start + 900);
  assert.doesNotMatch(crawlBlock, /listPublishedPagesForProject/);
  assert.match(crawlBlock, /listPages: listPublicPageAddressesForProject/);
});

test('the slim read uses the same filters, order and limit as the list, and no select=*', async () => {
  rows = [row(1, '')]; calls = []; fail = false;
  await store.listPublishedPagesForProject('p1');
  const full = calls.find((c) => c.table === 'pages_t').query;
  calls = [];
  await store.listPublicPageAddressesForProject('p1');
  const slim = calls.filter((c) => c.table === 'pages_t');
  assert.equal(slim.length, 1, 'one read of the pages table');
  const q = slim[0].query;
  assert.match(q, /^select=id,slug,updated_at,created_at,is_published,is_private,layout_sections&/);
  assert.doesNotMatch(q, /select=\*/);
  const tail = (s) => s.slice(s.indexOf('&'));
  assert.equal(tail(q), tail(full), 'same project, publish, private, order and limit filters');
  assert.equal(calls.filter((c) => c.table !== 'pages_t').length, 0, 'no theme or frame reads');
});

test('the sitemap XML is byte-identical to the one built from the full list', async () => {
  fail = false;
  rows = [
    row(1, ''),
    row(2, 'about'),
    row(3, 'blog-post-view'),
    row(4, 'event', { layout_sections: EVENT_SECTIONS }),
    row(5, 'admin-login'),
    row(6, 'secret', { is_private: true }),
    row(7, 'draft', { is_published: false }),
    row(8, 'About', { updated_at: '2025-12-01' }),
  ];
  const posts = [{ slug: 'a', status: 'published', projectId: 'p1', publishedAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-20T08:00:00Z' }];
  const events = [{ slug: 'meet', status: 'published', projectId: 'p1', updatedAt: '2026-11-21T08:00:00Z' }];
  const opts = { posts, events, now: Date.parse('2026-11-30T12:00:00Z') };
  const full = await store.listPublishedPagesForProject('p1');
  const slim = await store.listPublicPageAddressesForProject('p1');
  assert.equal(full.ok && slim.ok, true);
  const before = crawl.buildSitemapXml(PROJECT, full.data, 'wavecenter.com', opts);
  const after = crawl.buildSitemapXml(PROJECT, slim.data, 'wavecenter.com', opts);
  assert.equal(after, before);
  assert.match(after, /\/event\?event=meet/, 'the event page was found');
  assert.match(after, /\/blog-post-view\?post=a/, 'the post page was found');
});

test('a database error on the slim read answers "try later", never an empty sitemap', async () => {
  rows = [row(1, '')]; fail = true;
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = String(b || ''); } };
  const none = async () => ({ ok: true, status: 200, data: [] });
  await crawl.serveCrawlFile(res, '/sitemap.xml', PROJECT, {
    listPages: store.listPublicPageAddressesForProject, listPosts: none, listEvents: none,
  });
  fail = false;
  assert.equal(res.statusCode, 503);
  assert.ok(!res.body.includes('<urlset'));
});
