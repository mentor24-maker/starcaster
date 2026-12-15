'use strict';

/**
 * robots.txt and sitemap.xml for client sites (SC-936).
 *
 * Until 2026-11-29 every client site answered both with 404, so Google had no
 * page list for any of them. The rules tested here are the ones whose failure
 * is quiet: a wrong sitemap still answers 200.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const crawl = require('../../lib/publicSiteCrawlFiles');

const WAVE = { id: 'p-wave', name: 'WaveCenter', domain: 'wavecenter.com' };

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
    end(body) { this.body = String(body ?? ''); this.ended = true; },
  };
}

function locs(xml) {
  return Array.from(xml.matchAll(/<loc>([^<]*)<\/loc>/g)).map((m) => m[1]);
}

test('the home page is the bare origin, listed first', () => {
  const xml = crawl.buildSitemapXml(WAVE, [
    { slug: 'about', updatedAt: '2026-11-01T10:00:00Z' },
    { slug: '', updatedAt: '2026-11-02T10:00:00Z' },
  ]);
  assert.deepEqual(locs(xml), ['https://wavecenter.com/', 'https://wavecenter.com/about']);
  assert.match(xml, /<loc>https:\/\/wavecenter\.com\/<\/loc><lastmod>2026-11-02<\/lastmod>/);
});

test("a page slugged 'home' is also the home page, and '' and 'home' make one entry", () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: 'home' }, { slug: '' }]);
  assert.deepEqual(locs(xml), ['https://wavecenter.com/']);
});

test('private pages and the Page Not Found page are left out', () => {
  const xml = crawl.buildSitemapXml(WAVE, [
    { slug: '' },
    { slug: 'admin-dashboard' },
    { slug: 'crm' },
    { slug: 'blog-post-edit' },
    { slug: 'contact', isPrivate: true },
    { slug: 'draft-thing', isPublished: false },
    { slug: 'page-not-found' },
    { slug: 'admin-login' },
    { slug: 'lessons' },
  ]);
  assert.deepEqual(locs(xml), ['https://wavecenter.com/', 'https://wavecenter.com/lessons']);
});

test('nothing robots.txt blocks is listed in the sitemap', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: 'admin-login' }, { slug: 'admin' }, { slug: 'crm' }, { slug: 'crm-tips' }]);
  assert.deepEqual(locs(xml), ['https://wavecenter.com/crm-tips']);
});

test("the Not Found slug here is the one the public site uses", () => {
  // Two copies of one name drift; this fails the day they do.
  const source = fs.readFileSync(path.join(ROOT, 'components', 'BuilderPublicSitePage.tsx'), 'utf8');
  const match = source.match(/export const NOT_FOUND_PAGE_SLUG = "([^"]+)"/);
  assert.ok(match, 'NOT_FOUND_PAGE_SLUG not found in BuilderPublicSitePage.tsx');
  assert.equal(crawl.NOT_FOUND_PAGE_SLUG, match[1]);
});

test('an address with & is escaped, so the XML still parses', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: 'parts&labour' }]);
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), `unescaped & in:\n${xml}`);
  // encodeURIComponent turns & into %26 inside a path; the escape still guards
  // anything that reaches the file raw.
  assert.equal(crawl.xmlEscape('a&b<c>'), 'a&amp;b&lt;c&gt;');
});

test('with no usable request host, the origin is the stored domain without www.', () => {
  assert.equal(crawl.siteOrigin({ domain: 'www.WaveCenter.com' }), 'https://wavecenter.com');
  assert.equal(crawl.siteOrigin({ domain: 'https://brandonmarinoff.com/' }), 'https://brandonmarinoff.com');
  assert.equal(crawl.siteOrigin({ domain: '' }), '');
  assert.equal(crawl.siteOrigin({ domain: '' }, 'www.wavecenter.com'), '');
  const xml = crawl.buildSitemapXml({ domain: 'brandonmarinoff.com' }, [{ slug: '' }, { slug: 'books' }]);
  for (const loc of locs(xml)) assert.ok(loc.startsWith('https://brandonmarinoff.com/'), loc);
});

// Vercel's www/bare redirect runs before our function, so the Host that
// reaches us is the address the site really serves from. Every sitemap
// address must be that one: a redirecting address is "Page with redirect".
test('a www-primary site (brandonmarinoff.com) lists www. addresses', () => {
  const marinoff = { domain: 'brandonmarinoff.com' };
  const xml = crawl.buildSitemapXml(marinoff, [{ slug: '' }, { slug: 'books' }], 'www.brandonmarinoff.com');
  assert.deepEqual(locs(xml), ['https://www.brandonmarinoff.com/', 'https://www.brandonmarinoff.com/books']);
  const txt = crawl.buildRobotsTxt(marinoff, 'www.brandonmarinoff.com:443');
  assert.equal(txt.trim().split('\n').pop(), 'Sitemap: https://www.brandonmarinoff.com/sitemap.xml');
});

test('a bare-primary site (wavecenter.com) lists bare addresses', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: '' }, { slug: 'surf' }], 'wavecenter.com');
  assert.deepEqual(locs(xml), ['https://wavecenter.com/', 'https://wavecenter.com/surf']);
});

test('a host that is not this site never becomes the origin', () => {
  for (const host of ['evil.example', 'wavecenter.com.evil.example', 'starcaster.vercel.app', 'm.wavecenter.com']) {
    assert.equal(crawl.siteOrigin(WAVE, host), 'https://wavecenter.com', host);
  }
});

test('robots.txt allows the site, blocks the admin addresses, and names the sitemap last', () => {
  const txt = crawl.buildRobotsTxt(WAVE);
  assert.match(txt, /^User-agent: \*$/m);
  assert.match(txt, /^Disallow: \/admin-$/m);
  assert.match(txt, /^Disallow: \/crm\$$/m);
  assert.match(txt, /^Disallow: \/blog-post-edit\$$/m);
  assert.equal(txt.trim().split('\n').pop(), 'Sitemap: https://wavecenter.com/sitemap.xml');
});

const NO_ROWS = async () => ({ ok: true, status: 200, data: [] });

test('a failed page read answers 503, never an empty sitemap', async () => {
  for (const listPages of [
    async () => ({ ok: false, status: 500, error: 'boom' }),
    async () => { throw new Error('network'); },
    async () => ({ ok: true, data: null }),
  ]) {
    const res = fakeRes();
    await crawl.serveCrawlFile(res, '/sitemap.xml', WAVE, { listPages, listPosts: NO_ROWS, listEvents: NO_ROWS });
    assert.equal(res.statusCode, 503);
    assert.ok(!res.body.includes('<urlset'), 'a failed read must not produce a sitemap');
    assert.equal(res.headers['retry-after'], '300');
  }
});

test('a good read answers 200 XML with the pages', async () => {
  const res = fakeRes();
  await crawl.serveCrawlFile(res, '/sitemap.xml', WAVE, {
    listPages: async (id) => {
      assert.equal(id, 'p-wave');
      return { ok: true, status: 200, data: [{ slug: '' }, { slug: 'about' }] };
    },
    listPosts: NO_ROWS,
    listEvents: NO_ROWS,
  });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /^application\/xml/);
  assert.deepEqual(locs(res.body), ['https://wavecenter.com/', 'https://wavecenter.com/about']);
});

test('only the two crawl addresses are crawl files', () => {
  assert.ok(crawl.isCrawlFilePath('/robots.txt'));
  assert.ok(crawl.isCrawlFilePath('/sitemap.xml'));
  for (const p of ['/', '/about', '/robots', '/sitemap', '/foo.txt', '/blog/sitemap.xml', '/robots.txt/x']) {
    assert.ok(!crawl.isCrawlFilePath(p), p);
  }
});

// ── the page handler, with the two stores stubbed ───────────────────────────

function withStubs(stubs, fn) {
  const saved = {};
  for (const [rel, exports] of Object.entries(stubs)) {
    const id = require.resolve(path.join(ROOT, rel));
    saved[id] = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports };
  }
  return Promise.resolve(fn()).finally(() => {
    for (const [id, mod] of Object.entries(saved)) {
      if (mod) require.cache[id] = mod; else delete require.cache[id];
    }
  });
}

function fakeReq(host, url) {
  return { url, method: 'GET', headers: { host, 'x-forwarded-host': host } };
}

test('on a client domain the page handler answers the sitemap and robots.txt', async () => {
  await withStubs({
    'lib/projectsStore.js': {
      findProjectByDomain: async (d) => (d === 'wavecenter.com'
        ? { ok: true, status: 200, data: WAVE }
        : { ok: false, status: 404 }),
    },
    'lib/builderPagesStore.js': {
      listPublicPageAddressesForProject: async () => ({ ok: true, status: 200, data: [{ slug: '' }, { slug: 'surf' }] }),
    },
    'lib/blogPostsStore.js': { listPublishedPostsForProject: NO_ROWS },
    'lib/eventsStore.js': { listPublishedEventsForProject: NO_ROWS },
  }, async () => {
    const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
    const { handlePageRequest } = createPublicSitePageHandlers({ isRegisteredApiPath: () => false });

    const sitemap = fakeRes();
    await handlePageRequest(fakeReq('wavecenter.com', '/sitemap.xml'), sitemap, '/sitemap.xml');
    assert.equal(sitemap.statusCode, 200);
    assert.equal(sitemap.headers['x-site-handler'], 'crawl-file');
    assert.deepEqual(locs(sitemap.body), ['https://wavecenter.com/', 'https://wavecenter.com/surf']);

    const robots = fakeRes();
    await handlePageRequest(fakeReq('wavecenter.com', '/robots.txt'), robots, '/robots.txt');
    assert.equal(robots.statusCode, 200);
    assert.match(robots.body, /Sitemap: https:\/\/wavecenter\.com\/sitemap\.xml/);

    // The handler passes the Host through as it arrived, www. included.
    const wwwSitemap = fakeRes();
    await handlePageRequest(fakeReq('www.wavecenter.com', '/sitemap.xml'), wwwSitemap, '/sitemap.xml');
    assert.deepEqual(locs(wwwSitemap.body), ['https://www.wavecenter.com/', 'https://www.wavecenter.com/surf']);

    // An ordinary page is untouched: still the site shell.
    const page = fakeRes();
    await handlePageRequest(fakeReq('wavecenter.com', '/surf'), page, '/surf');
    assert.equal(page.headers['x-site-handler'], 'resolved');

    // A domain with no project keeps today's 404.
    const miss = fakeRes();
    await handlePageRequest(fakeReq('nobody.example', '/sitemap.xml'), miss, '/sitemap.xml');
    assert.equal(miss.statusCode, 404);
    assert.equal(miss.headers['x-site-handler'], 'domain-miss');
  });
});

// ── the Edge middleware: the reason these were 404 ──────────────────────────

test('the middleware forwards robots.txt and sitemap.xml on a client domain, and no other file', async () => {
  let mod;
  try {
    mod = await import(new URL('../../middleware.mjs', `file://${__filename}`).href);
  } catch (err) {
    assert.fail(`could not load middleware.mjs: ${err.message}`);
  }
  const run = (pathname, host = 'wavecenter.com') => mod.default(new Request(`https://${host}${pathname}`, {
    headers: { host },
  }));

  for (const p of ['/robots.txt', '/sitemap.xml']) {
    const out = await run(p);
    assert.ok(out, `${p} was not rewritten`);
    assert.equal(out.headers.get('x-middleware-rewrite'), `https://wavecenter.com/api${p}`);
  }
  for (const p of ['/foo.txt', '/logo.png', '/blog/sitemap.xml']) {
    assert.equal(await run(p), undefined, `${p} should not be rewritten`);
  }
  // The admin app's own host is still left alone.
  assert.equal(await run('/robots.txt', 'app.starcaster.pro'), undefined);

  // Vercel only runs the middleware on addresses its matcher names.
  const matcher = mod.config.matcher;
  assert.ok(matcher.includes('/robots.txt') && matcher.includes('/sitemap.xml'), 'matcher must name both files');
});

test('a failed site lookup answers 503 on the crawl files, and keeps the 404 elsewhere', async () => {
  for (const findProjectByDomain of [
    async () => ({ ok: false, status: 500, error: 'supabase down' }),
    async () => ({ ok: false, status: 0, error: 'fetch failed' }),
    async () => { throw new Error('network'); },
  ]) {
    await withStubs({
      'lib/projectsStore.js': { findProjectByDomain },
      'lib/builderPagesStore.js': { listPublicPageAddressesForProject: async () => ({ ok: true, data: [] }) },
    }, async () => {
      const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
      const { handlePageRequest } = createPublicSitePageHandlers({ isRegisteredApiPath: () => false });
      for (const p of ['/sitemap.xml', '/robots.txt']) {
        const res = fakeRes();
        await handlePageRequest(fakeReq('wavecenter.com', p), res, p);
        assert.equal(res.statusCode, 503, p);
        assert.equal(res.headers['retry-after'], '300', p);
        assert.ok(!res.body.includes('<urlset'), p);
      }
      // An ordinary page is not changed by this ticket.
      const page = fakeRes();
      await handlePageRequest(fakeReq('wavecenter.com', '/surf'), page, '/surf');
      assert.equal(page.headers['x-site-handler'], 'domain-miss');
    });
  }
});

// ── blog posts and events in the sitemap (SC-939) ───────────────────────────

const NOW = Date.parse('2026-11-30T12:00:00Z');
const MARINOFF = { id: 'p-marinoff', name: 'Brandon Marinoff', domain: 'brandonmarinoff.com' };

function post(slug, extra = {}) {
  return { slug, status: 'published', projectId: 'p-wave', publishedAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-20T08:00:00Z', ...extra };
}
function event(slug, extra = {}) {
  return { slug, status: 'published', projectId: 'p-wave', updatedAt: '2026-11-21T08:00:00Z', ...extra };
}
const EVENT_PAGE = {
  slug: 'event',
  layoutSections: [{ id: 's1', columns: [{ modules: [{ id: 'm1', type: 'event-detail', settings: {} }] }] }],
};

function urls(xml) {
  return Array.from(xml.matchAll(/<url><loc>([^<]*)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?<\/url>/g))
    .map((m) => ({ loc: m[1], lastmod: m[2] || '' }));
}

test('published posts are listed on the blog-post-view page, each with a lastmod', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: '' }, { slug: 'blog-post-view' }, { slug: 'blog-post' }], 'wavecenter.com', {
    posts: [post('waves'), post('boards'), post('tides', { updatedAt: '', publishedAt: '2026-09-09T00:00:00Z' })],
    now: NOW,
  });
  const posts = urls(xml).filter((u) => u.loc.includes('?post='));
  assert.deepEqual(posts, [
    { loc: 'https://wavecenter.com/blog-post-view?post=boards', lastmod: '2026-11-20' },
    { loc: 'https://wavecenter.com/blog-post-view?post=tides', lastmod: '2026-09-09' },
    { loc: 'https://wavecenter.com/blog-post-view?post=waves', lastmod: '2026-11-20' },
  ]);
});

test('a site with only a blog-post page (Delray) uses /blog-post', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: '' }, { slug: 'blog-post' }], 'wavecenter.com', { posts: [post('serve')], now: NOW });
  assert.ok(locs(xml).includes('https://wavecenter.com/blog-post?post=serve'));
});

test('the post address is exactly the canonical the post page names (SC-938)', () => {
  const { buildHeadInfo } = require('../../lib/publicSiteHead');
  for (const host of ['wavecenter.com', 'www.wavecenter.com']) {
    const p = post('Café & Surf');
    const xmlLocs = locs(crawl.buildSitemapXml(WAVE, [{ slug: 'blog-post-view' }], host, { posts: [p], now: NOW }))
      .filter((l) => l.includes('?post=')).map((l) => l.replace(/&amp;/g, '&'));
    const head = buildHeadInfo({
      project: WAVE,
      page: { slug: 'blog-post-view', name: 'Post' },
      lookup: 'found',
      pathname: '/blog-post-view',
      search: `?post=${encodeURIComponent(p.slug)}`,
      requestHost: host,
      post: p,
    });
    assert.ok(head.canonical, 'the head must name a canonical for a published post');
    assert.deepEqual(xmlLocs, [head.canonical]);
  }
});

test('the post page candidates match the post editor', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/builder-client/blog-post-editor-meta.ts'), 'utf8');
  const m = src.match(/POST_PAGE_SLUG_CANDIDATES\s*=\s*\[([^\]]*)\]/);
  assert.ok(m, 'POST_PAGE_SLUG_CANDIDATES not found in blog-post-editor-meta.ts');
  const ts = Array.from(m[1].matchAll(/"([^"]+)"|'([^']+)'/g)).map((x) => x[1] || x[2]);
  assert.deepEqual(crawl.POST_PAGE_SLUG_CANDIDATES, ts);
});

test('drafts, scheduled posts, draft events and cancelled events never appear', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: 'blog-post-view' }, EVENT_PAGE], 'wavecenter.com', {
    posts: [post('live'), post('draft', { status: 'draft' }), post('later', { publishedAt: '2026-12-25T00:00:00Z' })],
    events: [event('open'), event('wip', { status: 'draft' }), event('off', { status: 'cancelled' })],
    now: NOW,
  });
  const listed = locs(xml);
  assert.ok(listed.includes('https://wavecenter.com/blog-post-view?post=live'));
  assert.ok(listed.includes('https://wavecenter.com/event?event=open'));
  for (const gone of ['draft', 'later', 'wip', 'off']) {
    assert.ok(!listed.some((l) => l.endsWith(`=${gone}`)), `${gone} must not be listed`);
  }
});

test('events appear only when a published page holds an event-detail module, at that page', () => {
  const events = [event('swim-meet', { recurrence: { freq: 'weekly' } })];
  const without = crawl.buildSitemapXml(WAVE, [{ slug: '' }, { slug: 'calendar' }], 'wavecenter.com', { events, now: NOW });
  assert.ok(!without.includes('?event='), 'no event page, no events');

  const privatePage = { ...EVENT_PAGE, isPrivate: true };
  const hidden = crawl.buildSitemapXml(WAVE, [{ slug: '' }, privatePage], 'wavecenter.com', { events, now: NOW });
  assert.ok(!hidden.includes('?event='), 'a private event page is not an event page');

  const xml = crawl.buildSitemapXml(WAVE, [{ slug: '' }, EVENT_PAGE], 'wavecenter.com', { events, now: NOW });
  const ev = urls(xml).filter((u) => u.loc.includes('?event='));
  // A repeating event is ONE entry.
  assert.deepEqual(ev, [{ loc: 'https://wavecenter.com/event?event=swim-meet', lastmod: '2026-11-21' }]);
});

test('posts and events use the same www.-or-bare origin as the pages', () => {
  const pages = [{ slug: '' }, { slug: 'blog-post-view' }, EVENT_PAGE];
  const xml = crawl.buildSitemapXml(MARINOFF, pages, 'www.brandonmarinoff.com', {
    posts: [post('a')], events: [event('b')], now: NOW,
  });
  const all = locs(xml);
  assert.ok(all.length === 5, all.join(', '));
  for (const loc of all) assert.ok(loc.startsWith('https://www.brandonmarinoff.com/'), loc);
});

test('order: pages, then posts, then events, so an unchanged site gives an unchanged file', () => {
  const pages = [{ slug: 'blog-post-view' }, EVENT_PAGE, { slug: '' }];
  const xml = crawl.buildSitemapXml(WAVE, pages, 'wavecenter.com', {
    posts: [post('z'), post('a')], events: [event('y'), event('b')], now: NOW,
  });
  assert.deepEqual(locs(xml), [
    'https://wavecenter.com/',
    'https://wavecenter.com/blog-post-view',
    'https://wavecenter.com/event',
    'https://wavecenter.com/blog-post-view?post=a',
    'https://wavecenter.com/blog-post-view?post=z',
    'https://wavecenter.com/event?event=b',
    'https://wavecenter.com/event?event=y',
  ]);
});

test('a slug with & is percent-encoded and the XML stays well-formed', () => {
  const xml = crawl.buildSitemapXml(WAVE, [{ slug: 'blog-post-view' }], 'wavecenter.com', { posts: [post('a&b c')], now: NOW });
  assert.ok(locs(xml).includes('https://wavecenter.com/blog-post-view?post=a%26b%20c'));
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), 'a bare & would break the XML');
});

test('a failed post or event read answers 503 with Retry-After, never a shorter sitemap', async () => {
  const pages = async () => ({ ok: true, status: 200, data: [{ slug: '' }, { slug: 'blog-post-view' }, EVENT_PAGE] });
  const bad = [
    async () => ({ ok: false, status: 500, error: 'boom' }),
    async () => { throw new Error('network'); },
    async () => ({ ok: true, data: null }),
    undefined, // a reader that was never passed in
  ];
  for (const which of ['listPosts', 'listEvents']) {
    for (const reader of bad) {
      const res = fakeRes();
      await crawl.serveCrawlFile(res, '/sitemap.xml', WAVE, {
        listPages: pages, listPosts: NO_ROWS, listEvents: NO_ROWS, [which]: reader,
      });
      assert.equal(res.statusCode, 503, `${which} failing must answer 503`);
      assert.equal(res.headers['retry-after'], '300');
      assert.ok(!res.body.includes('<urlset'));
    }
  }
});

test('a site with no post page or event page does not read them, so their failure cannot 503 it', async () => {
  const boom = async () => ({ ok: false, status: 500, error: 'boom' });
  const res = fakeRes();
  await crawl.serveCrawlFile(res, '/sitemap.xml', WAVE, {
    listPages: async () => ({ ok: true, status: 200, data: [{ slug: '' }, { slug: 'about' }] }),
    listPosts: boom,
    listEvents: boom,
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(locs(res.body), ['https://wavecenter.com/', 'https://wavecenter.com/about']);
});

test('the handler reads posts and events for THIS project only, and lists them', async () => {
  const asked = [];
  const posts = { 'p-wave': [post('wave-post')], 'p-other': [post('other-post', { projectId: 'p-other' })] };
  const events = { 'p-wave': [event('wave-event')], 'p-other': [event('other-event', { projectId: 'p-other' })] };
  await withStubs({
    'lib/projectsStore.js': {
      findProjectByDomain: async (d) => (d === 'wavecenter.com' ? { ok: true, status: 200, data: WAVE } : { ok: false, status: 404 }),
    },
    'lib/builderPagesStore.js': {
      listPublicPageAddressesForProject: async () => ({ ok: true, status: 200, data: [{ slug: '' }, { slug: 'blog-post-view' }, EVENT_PAGE] }),
    },
    'lib/blogPostsStore.js': {
      listPublishedPostsForProject: async (id) => { asked.push(['posts', id]); return { ok: true, status: 200, data: posts[id] || [] }; },
    },
    'lib/eventsStore.js': {
      listPublishedEventsForProject: async (id) => { asked.push(['events', id]); return { ok: true, status: 200, data: events[id] || [] }; },
    },
  }, async () => {
    const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
    const { handlePageRequest } = createPublicSitePageHandlers({ isRegisteredApiPath: () => false });
    const res = fakeRes();
    await handlePageRequest(fakeReq('wavecenter.com', '/sitemap.xml'), res, '/sitemap.xml');
    assert.equal(res.statusCode, 200);
    const all = locs(res.body);
    assert.ok(all.includes('https://wavecenter.com/blog-post-view?post=wave-post'));
    assert.ok(all.includes('https://wavecenter.com/event?event=wave-event'));
    assert.ok(!res.body.includes('other-'), 'another project\'s posts or events must never appear');
    assert.deepEqual(asked.sort(), [['events', 'p-wave'], ['posts', 'p-wave']]);
  });
});

// ── the store reads behind it ───────────────────────────────────────────────

for (const [label, rel, fnName, row] of [
  ['posts', 'lib/blogPostsStore.js', 'listPublishedPostsForProject', (i, project) => ({ id: `p${i}`, project_id: project, slug: `post-${i}`, status: 'published' })],
  ['events', 'lib/eventsStore.js', 'listPublishedEventsForProject', (i, project) => ({ id: `e${i}`, project_id: project, slug: `event-${i}`, status: 'published' })],
]) {
  const store = require(path.join(ROOT, rel));

  test(`${label}: every row is read, past the 100-row page`, async () => {
    const total = 250;
    const queries = [];
    const query = async ({ query: q }) => {
      queries.push(q);
      const limit = Number(q.match(/limit=(\d+)/)[1]);
      const offset = Number(q.match(/offset=(\d+)/)[1]);
      const data = [];
      for (let i = offset; i < Math.min(total, offset + limit); i += 1) data.push(row(i, 'p-wave'));
      return { ok: true, status: 200, data };
    };
    const res = await store[fnName]('p-wave', { query, pageSize: 100 });
    assert.equal(res.ok, true);
    assert.equal(res.data.length, total);
    assert.ok(queries.length >= 3);
    for (const q of queries) {
      assert.match(q, /project_id=eq\.p-wave/);
      assert.match(q, /status=eq\.published/);
    }
  });

  test(`${label}: a refused read is reported, never an empty list`, async () => {
    let calls = 0;
    const query = async () => {
      calls += 1;
      return calls === 1
        ? { ok: true, status: 200, data: Array.from({ length: 100 }, (_, i) => row(i, 'p-wave')) }
        : { ok: false, status: 503, error: 'disk IO budget' };
    };
    const res = await store[fnName]('p-wave', { query, pageSize: 100 });
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
  });

  test(`${label}: with Supabase configured, a passing "schema cache" error is a failure, never the local file`, async () => {
    // PostgREST answers this while Supabase restarts or is overloaded (PGRST002).
    // The store's cached table probe reads it as "no such table"; the sitemap
    // reader must not go through that probe, or it answers ok with no rows.
    const supabaseId = require.resolve(path.join(ROOT, 'lib/supabase.js'));
    const storeId = require.resolve(path.join(ROOT, rel));
    const realSupabase = require(supabaseId);
    const savedStore = require.cache[storeId];
    let calls = 0;
    delete require.cache[storeId];
    try {
      await withStubs({
        'lib/supabase.js': {
          ...realSupabase,
          isConfigured: () => true,
          tableConfig: () => ({ ...realSupabase.tableConfig(), blogPosts: 'blog_posts', events: 'events' }),
          sbQuery: async () => {
            calls += 1;
            return { ok: false, status: 503, error: 'Could not query the database for the schema cache. Retrying.' };
          },
        },
      }, async () => {
        const fresh = require(storeId);
        const res = await fresh[fnName]('p-wave');
        assert.ok(calls >= 1, 'Supabase must be asked');
        assert.equal(res.ok, false, 'a refused read must be reported, not answered from the local file');
        assert.equal(res.status, 503);
      });
    } finally {
      if (savedStore) require.cache[storeId] = savedStore; else delete require.cache[storeId];
    }
  });

  test(`${label}: a reader that ignores the offset stops with a failure, never loops forever`, async () => {
    const query = async () => ({ ok: true, status: 200, data: Array.from({ length: 10 }, (_, i) => row(i, 'p-wave')) });
    const res = await store[fnName]('p-wave', { query, pageSize: 10 });
    assert.equal(res.ok, false);
  });

  test(`${label}: no project id is refused, never "every project"`, async () => {
    let called = false;
    const res = await store[fnName]('', { query: async () => { called = true; return { ok: true, data: [] }; } });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.equal(called, false);
  });

  test(`${label}: a row stamped with another project is dropped`, async () => {
    const query = async () => ({ ok: true, status: 200, data: [row(1, 'p-wave'), row(2, 'p-other')] });
    const res = await store[fnName]('p-wave', { query });
    assert.deepEqual(res.data.map((x) => x.slug), [row(1).slug]);
  });
}
