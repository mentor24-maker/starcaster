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

test('a failed page read answers 503, never an empty sitemap', async () => {
  for (const listPages of [
    async () => ({ ok: false, status: 500, error: 'boom' }),
    async () => { throw new Error('network'); },
    async () => ({ ok: true, data: null }),
  ]) {
    const res = fakeRes();
    await crawl.serveCrawlFile(res, '/sitemap.xml', WAVE, { listPages });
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
      listPublishedPagesForProject: async () => ({ ok: true, status: 200, data: [{ slug: '' }, { slug: 'surf' }] }),
    },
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
      'lib/builderPagesStore.js': { listPublishedPagesForProject: async () => ({ ok: true, data: [] }) },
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
