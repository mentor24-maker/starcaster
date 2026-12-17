'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * News Headlines module (SC-1113): lib/newsFeeds.js and routes/newsHeadlines.js.
 * Saved sample feeds and a fake fetch — no network, no database.
 */

const feeds = require('../../lib/newsFeeds.js');

const PUBLIC_LOOKUP = async () => [{ address: '93.184.216.34', family: 4 }];

const RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Sample</title>
<item>
  <title>Older story</title>
  <link>https://news.example.com/older</link>
  <pubDate>Mon, 14 Dec 2026 08:00:00 GMT</pubDate>
  <description><![CDATA[<p>The <b>older</b> story &amp; its details.</p>]]></description>
</item>
<item>
  <title>Newest story</title>
  <link>https://news.example.com/newest</link>
  <pubDate>Tue, 15 Dec 2026 09:30:00 GMT</pubDate>
  <description>Short note</description>
</item>
</channel></rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom sample</title>
<entry>
  <title>Atom middle story</title>
  <link rel="self" href="https://other.example.org/self"/>
  <link rel="alternate" href="https://other.example.org/middle"/>
  <updated>2026-12-15T05:00:00Z</updated>
  <summary>An Atom summary.</summary>
</entry>
</feed>`;

function fakeFetch(bodies, calls = []) {
  return async (url) => {
    calls.push(url);
    const body = bodies[url];
    if (body instanceof Error) throw body;
    if (body === undefined) return { ok: false, status: 404, headers: new Map(), body: null, text: async () => '' };
    return { ok: true, status: 200, headers: new Map(), body: null, text: async () => body };
  };
}

test.beforeEach(() => feeds.clearCache());

test('RSS 2.0 is read: title, link, date, plain excerpt', () => {
  const items = feeds.parseFeed(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[1].title, 'Newest story');
  assert.equal(items[1].link, 'https://news.example.com/newest');
  assert.equal(items[1].publishedAt, '2026-12-15T09:30:00.000Z');
  assert.equal(items[0].excerpt, 'The older story & its details.');
});

test('Atom is read, and the alternate link wins over rel=self', () => {
  const [item] = feeds.parseFeed(ATOM);
  assert.equal(item.title, 'Atom middle story');
  assert.equal(item.link, 'https://other.example.org/middle');
  assert.equal(item.publishedAt, '2026-12-15T05:00:00.000Z');
  assert.equal(item.excerpt, 'An Atom summary.');
});

test('markup in a title or excerpt arrives as plain text', () => {
  const xml = `<rss><channel><item>
    <title>&lt;script&gt;alert(1)&lt;/script&gt;Big &lt;b&gt;news&lt;/b&gt;</title>
    <link>https://news.example.com/x</link>
    <description><![CDATA[<img src=x onerror=alert(1)>Read <a href="javascript:alert(2)">this</a><script>evil()</script>]]></description>
  </item></channel></rss>`;
  const [item] = feeds.parseFeed(xml);
  assert.equal(item.title, 'Big news');
  assert.equal(item.excerpt, 'Read this');
  for (const text of [item.title, item.excerpt]) assert.ok(!/[<>]/.test(text), `no angle bracket in "${text}"`);
});

test('a link that is not http(s) drops the headline', () => {
  const xml = `<rss><channel>
    <item><title>Bad</title><link>javascript:alert(1)</link></item>
    <item><title>Bad data</title><link>data:text/html,hi</link></item>
    <item><title>Relative</title><link>/just/a/path</link></item>
    <item><title>Good</title><link>https://news.example.com/good</link></item>
  </channel></rss>`;
  const items = feeds.parseFeed(xml);
  assert.deepEqual(items.map((i) => i.title), ['Good']);
});

test('several feeds merge newest first and are capped at the count', async () => {
  const fetchImpl = fakeFetch({
    'https://news.example.com/rss': RSS,
    'https://other.example.org/atom': ATOM,
  });
  const list = [
    { url: 'https://news.example.com/rss', source: 'Example', topic: 'World' },
    { url: 'https://other.example.org/atom', source: 'Other', topic: '' },
  ];
  const all = await feeds.loadHeadlines(list, 10, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.deepEqual(all.items.map((i) => i.title), ['Newest story', 'Atom middle story', 'Older story']);
  assert.equal(all.items[0].source, 'Example');
  assert.equal(all.items[0].topic, 'World');
  assert.equal(all.items[1].source, 'Other');
  assert.deepEqual(all.problems, []);

  const capped = await feeds.loadHeadlines(list, 2, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.deepEqual(capped.items.map((i) => i.title), ['Newest story', 'Atom middle story']);
});

test('the same story from a repeating feed or two overlapping feeds shows once, newest kept', async () => {
  const repeat = RSS.replace('</channel>', `<item><title>Newest story again</title><link>https://news.example.com/newest</link><pubDate>Tue, 15 Dec 2026 09:30:00 GMT</pubDate></item></channel>`);
  const fetchImpl = fakeFetch({
    'https://a.example.com/rss': repeat,
    'https://b.example.com/rss': RSS,
  });
  const out = await feeds.loadHeadlines(
    [{ url: 'https://a.example.com/rss', source: 'A' }, { url: 'https://b.example.com/rss', source: 'B' }], 6,
    { fetchImpl, lookup: PUBLIC_LOOKUP }
  );
  const links = out.items.map((i) => i.link);
  assert.equal(new Set(links).size, links.length, 'no link appears twice');
  assert.deepEqual(links.sort(), ['https://news.example.com/newest', 'https://news.example.com/older']);
});

test('a story dated in the future is shown as of now, not as the newest by days', async () => {
  const future = RSS.replace('Tue, 15 Dec 2026 09:30:00 GMT', 'Tue, 22 Dec 2026 09:30:00 GMT');
  const fetchImpl = fakeFetch({ 'https://future.example.com/rss': future });
  const now = Date.parse('2026-12-17T12:00:00Z');
  const out = await feeds.loadHeadlines(
    [{ url: 'https://future.example.com/rss', source: 'Example' }], 6,
    { fetchImpl, lookup: PUBLIC_LOOKUP, now: () => now }
  );
  const newest = out.items.find((i) => i.title === 'Newest story');
  assert.equal(newest.publishedAt, new Date(now).toISOString());
});

test('the count is clamped to 1..24 and defaults to 6', () => {
  assert.equal(feeds.clampCount('100'), 24);
  assert.equal(feeds.clampCount('0'), 1);
  assert.equal(feeds.clampCount(undefined), 6);
  assert.equal(feeds.clampCount('abc'), 6);
});

test('a feed is read once in 15 minutes, and again after', async () => {
  const calls = [];
  const fetchImpl = fakeFetch({ 'https://news.example.com/rss': RSS }, calls);
  let clock = 1_000_000;
  const deps = { fetchImpl, lookup: PUBLIC_LOOKUP, now: () => clock };
  const list = [{ url: 'https://news.example.com/rss', source: 'Example' }];
  await feeds.loadHeadlines(list, 6, deps);
  clock += 14 * 60 * 1000;
  await feeds.loadHeadlines(list, 6, deps);
  assert.equal(calls.length, 1, 'second read inside 15 minutes comes from the keep');
  clock += 2 * 60 * 1000;
  await feeds.loadHeadlines(list, 6, deps);
  assert.equal(calls.length, 2, 'a read past 15 minutes goes back to the feed');
});

test('a failed read is not kept: the next visit tries again', async () => {
  const calls = [];
  const fetchImpl = fakeFetch({}, calls);
  const list = [{ url: 'https://news.example.com/gone', source: 'Gone' }];
  await feeds.loadHeadlines(list, 6, { fetchImpl, lookup: PUBLIC_LOOKUP });
  await feeds.loadHeadlines(list, 6, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.equal(calls.length, 2);
});

test('a private address is refused with a named reason, and the other feeds still show', async () => {
  const calls = [];
  const fetchImpl = fakeFetch({ 'https://news.example.com/rss': RSS }, calls);
  const out = await feeds.loadHeadlines([
    { url: 'https://news.example.com/rss', source: 'Example' },
    { url: 'http://127.0.0.1/', source: 'Local' },
  ], 6, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.equal(out.items.length, 2);
  assert.equal(out.problems.length, 1);
  assert.equal(out.problems[0].source, 'Local');
  assert.match(out.problems[0].reason, /private or internal network/);
  assert.ok(!calls.includes('http://127.0.0.1/'), 'the private address was never requested');
});

test('a page that is not a feed names that as the reason', async () => {
  const fetchImpl = fakeFetch({ 'https://news.example.com/page': '<html><body>Hello</body></html>' });
  const out = await feeds.loadHeadlines([{ url: 'https://news.example.com/page', source: 'BBC' }], 6, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.deepEqual(out.items, []);
  assert.equal(out.problems[0].reason, 'the address did not return a news feed');
});

test('a feed that times out names that as the reason', async () => {
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const fetchImpl = fakeFetch({ 'https://slow.example.com/rss': timeout });
  const out = await feeds.loadHeadlines([{ url: 'https://slow.example.com/rss', source: 'Slow' }], 6, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.equal(out.problems[0].reason, 'the feed did not answer in time');
});

test('a feed larger than the limit is refused rather than read whole', async () => {
  const big = new Uint8Array(3 * 1024 * 1024);
  const fetchImpl = async () => ({
    ok: true, status: 200, headers: new Map(),
    body: { getReader: () => { let sent = false; return { read: async () => (sent ? { done: true } : (sent = true, { done: false, value: big })), cancel: async () => {} }; } },
  });
  const out = await feeds.loadHeadlines([{ url: 'https://big.example.com/rss', source: 'Big' }], 6, { fetchImpl, lookup: PUBLIC_LOOKUP });
  assert.match(out.problems[0].reason, /too large/);
});

test('the saved feed list is cleaned: bad addresses dropped, source falls back to the host, at most 10', () => {
  const raw = JSON.stringify([
    { url: 'https://www.bbc.co.uk/news/rss.xml', source: '', topic: ' Sports ' },
    { url: 'ftp://nope.example.com/x', source: 'FTP' },
    { url: 'not a url', source: 'Junk' },
    { url: 'https://v.example.com/rss', source: '<b>Variety</b>' },
    ...Array.from({ length: 20 }, (_, i) => ({ url: `https://f${i}.example.com/rss`, source: `F${i}` })),
  ]);
  const list = feeds.normalizeFeeds(raw);
  assert.equal(list.length, 10);
  assert.equal(list[0].source, 'bbc.co.uk');
  assert.equal(list[0].topic, 'Sports');
  assert.equal(list[1].source, 'Variety');
  assert.deepEqual(feeds.normalizeFeeds('not json'), []);
});

// ── The two doors ──────────────────────────────────────────────────────────

function loadRoute({ page, draft = page, snapshot = page, bindOk = true } = {}) {
  const calls = { fullDraftReads: 0 };
  const resolveFrom = (p) => require.resolve(`../../${p}`);
  const stubs = {
    [resolveFrom('lib/publicSiteHostBinding.js')]: {
      resolvePublicProjectForRequest: async (_req, claimed) => (bindOk ? { ok: true, projectId: String(claimed) } : { ok: false, status: 403, error: 'no', code: 'X' }),
    },
    [resolveFrom('lib/publishedPageRead.js')]: {
      getPublishedPageById: async (projectId, pageId) => (snapshot && String(snapshot.id) === String(pageId) && snapshot.projectId === projectId ? snapshot : null),
    },
    [resolveFrom('lib/builderPagesStore.js')]: {
      isPagePublic: async (projectId, pageId) => ({
        ok: true, status: 200,
        data: !!(draft && String(draft.id) === String(pageId) && draft.projectId === projectId),
      }),
      getPublishedPageById: async (projectId, pageId) => {
        calls.fullDraftReads += 1;
        return {
          ok: true, status: 200,
          data: draft && String(draft.id) === String(pageId) && draft.projectId === projectId ? draft : null,
        };
      },
    },
  };
  const saved = {};
  for (const [id, exports] of Object.entries(stubs)) {
    saved[id] = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports };
  }
  delete require.cache[resolveFrom('routes/newsHeadlines.js')];
  const route = require('../../routes/newsHeadlines.js');
  return {
    route,
    calls,
    restore() {
      delete require.cache[resolveFrom('routes/newsHeadlines.js')];
      for (const [id, old] of Object.entries(saved)) { if (old) require.cache[id] = old; else delete require.cache[id]; }
    },
  };
}

function fakeRes() {
  const res = { statusCode: 0, body: '', headers: {}, setHeader(k, v) { this.headers[k] = v; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, end(b) { this.body = b || ''; } };
  return res;
}

const PAGE = {
  id: 7, projectId: 'p1',
  layoutSections: [{ id: 's1', modules: [
    { id: 'm-news', type: 'news-headlines', settings: { feeds: JSON.stringify([{ url: 'https://news.example.com/rss', source: 'Example' }]), count: '6' } },
    { id: 'm-text', type: 'text', settings: {} },
  ] }],
};

test('findModule returns only a News Headlines module on that page', () => {
  const { route, restore } = loadRoute({ page: PAGE });
  try {
    assert.equal(route.findModule(PAGE, 'm-news').id, 'm-news');
    assert.equal(route.findModule(PAGE, 'm-text'), null, 'a text module is not a news module');
    assert.equal(route.findModule(PAGE, 'nope'), null);
    assert.equal(route.findModule(null, 'm-news'), null);
  } finally { restore(); }
});

test('the public door refuses a module that is not on a published page of that project', async () => {
  const { route, restore } = loadRoute({ page: PAGE });
  try {
    const call = async (query) => {
      const res = fakeRes();
      const req = { method: 'GET', url: `/api/public/news-headlines?${query}`, headers: { host: 'localhost' }, socket: { remoteAddress: '203.0.113.9' } };
      await route.handle(req, res, '/api/public/news-headlines', 'GET');
      return res;
    };
    assert.equal((await call('projectId=p1&pageId=7&moduleId=m-text')).statusCode, 404);
    assert.equal((await call('projectId=p1&pageId=7&moduleId=missing')).statusCode, 404);
    assert.equal((await call('projectId=other&pageId=7&moduleId=m-news')).statusCode, 404, 'another project cannot read this page');
    assert.equal((await call('projectId=p1&pageId=8&moduleId=m-news')).statusCode, 404, 'an unpublished or unknown page');
    assert.equal((await call('projectId=p1&moduleId=m-news')).statusCode, 400);
  } finally { restore(); }
});

test('the public door takes no feed address from the caller', () => {
  const fs = require('fs');
  const source = fs.readFileSync(require.resolve('../../routes/newsHeadlines.js'), 'utf8');
  const publicPart = source.slice(source.indexOf('async function handlePublic'), source.indexOf('async function handlePreview'));
  assert.ok(!/searchParams\.get\('(feeds?|url)'\)/.test(publicPart), 'handlePublic must not read a feed or url from the request');
  assert.ok(/settings\.feeds/.test(publicPart), 'the feed list comes from the module saved settings');
});

test('the door is registered ahead of builder and publicSite', () => {
  const fs = require('fs');
  const index = fs.readFileSync(require.resolve('../../routes/index.js'), 'utf8');
  const at = index.indexOf('  newsHeadlines,\n');
  assert.ok(at > 0, 'newsHeadlines is in ROUTE_MODULES');
  assert.ok(at < index.indexOf('  builder,\n'), 'ahead of builder');
  assert.ok(at < index.indexOf('  publicSite,\n'), 'ahead of publicSite');
});

test('an unpublished or private page is not served even though a snapshot of it is still kept', async () => {
  // The drafts read finds no public page (unpublished / private); a snapshot survives.
  const { route, restore } = loadRoute({ page: PAGE, draft: null, snapshot: PAGE });
  try {
    assert.equal(await route.readPublishedPage('p1', '7'), null);
    const res = fakeRes();
    const req = { method: 'GET', url: '/api/public/news-headlines?projectId=p1&pageId=7&moduleId=m-news', headers: { host: 'localhost' }, socket: { remoteAddress: '203.0.113.10' } };
    await route.handle(req, res, '/api/public/news-headlines', 'GET');
    assert.equal(res.statusCode, 404);
  } finally { restore(); }
});

test('a page with a snapshot never pays for the full draft build (saved sections, themes)', async () => {
  const { route, calls, restore } = loadRoute({ page: PAGE, draft: PAGE, snapshot: PAGE });
  try {
    const page = await route.readPublishedPage('p1', '7');
    assert.equal(route.findModule(page, 'm-news').id, 'm-news');
    assert.equal(calls.fullDraftReads, 0, 'the whole-page draft read must only run when there is no snapshot');
  } finally { restore(); }
});

test('with no snapshot the module is read from the draft page as served (live header/footer swapped in)', async () => {
  const served = { id: 7, projectId: 'p1', layoutSections: [{ id: 'hdr', modules: [
    { id: 'm-head', type: 'news-headlines', settings: { feeds: '[]' } },
  ] }] };
  const { route, restore } = loadRoute({ page: PAGE, draft: served, snapshot: null });
  try {
    const page = await route.readPublishedPage('p1', '7');
    assert.equal(route.findModule(page, 'm-head').id, 'm-head');
    assert.equal(route.findModule(page, 'm-news'), null, 'the stale stored copy is not consulted');
  } finally { restore(); }
});
